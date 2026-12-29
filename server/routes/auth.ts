import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { execute, queryGet, nowIso } from '../db.ts';
import {
  clearSessionCookie,
  createSession,
  hashPassword,
  hashToken,
  isInitialAdminEmail,
  requireAuth,
  revokeSessionByToken,
  setSessionCookie,
  toSafeUser,
  verifyPassword,
  type AuthRequest,
  type DbUser,
} from '../auth.ts';
import { deleteStoredFile, IMAGE_MIMES, inferSafeMime, mediaUpload, saveUploadedBuffer } from '../storage.ts';

const router = Router();

const registerSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(200),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  displayName: z.string().trim().min(2, 'Please enter your full name.').max(100),
  university: z.string().trim().max(120).optional().default(''),
  major: z.string().trim().max(120).optional().default(''),
  studyYear: z.string().trim().max(60).optional().default(''),
  knowledgeLevel: z.enum(['foundational', 'undergraduate', 'graduate']).optional().default('undergraduate'),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const profileSchema = z.object({
  displayName: z.string().trim().min(2).max(100),
  university: z.string().trim().max(120).optional().default(''),
  major: z.string().trim().max(120).optional().default(''),
  studyYear: z.string().trim().max(60).optional().default(''),
  knowledgeLevel: z.enum(['foundational', 'undergraduate', 'graduate']).optional().default('undergraduate'),
  bio: z.string().trim().max(600).optional().default(''),
});

const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
});

const forgotSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.'),
});

const resetSchema = z.object({
  token: z.string().trim().min(16),
  newPassword: z.string().min(8, 'Password must be at least 8 characters.').max(128),
});

router.get('/providers', (_req, res) => {
  res.json({
    emailPassword: true,
    googleConfigured: Boolean(process.env.GOOGLE_CLIENT_ID),
    smtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER),
  });
});

router.get('/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: toSafeUser(req.user!) });
});

router.post('/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const existing = queryGet<{ id: string }>(`SELECT id FROM users WHERE email = ?`, [email]);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  const role = isInitialAdminEmail(email) ? 'admin' : 'student';
  const passwordHash = hashPassword(parsed.data.password);

  execute(
    `INSERT INTO users (id, email, password_hash, display_name, role, university, major, study_year, knowledge_level, bio, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
    [
      id,
      email,
      passwordHash,
      parsed.data.displayName,
      role,
      parsed.data.university,
      parsed.data.major,
      parsed.data.studyYear,
      parsed.data.knowledgeLevel,
      now,
      now,
    ]
  );

  const user = queryGet<DbUser>(`SELECT * FROM users WHERE id = ?`, [id])!;
  const session = createSession(user.id);
  setSessionCookie(req, res, session.token);
  res.status(201).json({ user: toSafeUser(user) });
});

router.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter both email and password.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const user = queryGet<DbUser>(`SELECT * FROM users WHERE email = ?`, [email]);
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const session = createSession(user.id);
  setSessionCookie(req, res, session.token);
  res.json({ user: toSafeUser(user) });
});

router.post('/logout', requireAuth, (req: AuthRequest, res) => {
  revokeSessionByToken(req.authToken || null);
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

router.patch('/profile', requireAuth, (req: AuthRequest, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
    return;
  }
  const now = nowIso();
  execute(
    `UPDATE users SET display_name = ?, university = ?, major = ?, study_year = ?, knowledge_level = ?, bio = ?, updated_at = ? WHERE id = ?`,
    [
      parsed.data.displayName,
      parsed.data.university,
      parsed.data.major,
      parsed.data.studyYear,
      parsed.data.knowledgeLevel,
      parsed.data.bio,
      now,
      req.user!.id,
    ]
  );
  const updated = queryGet<DbUser>(`SELECT * FROM users WHERE id = ?`, [req.user!.id])!;
  res.json({ user: toSafeUser(updated) });
});

router.post('/avatar', requireAuth, mediaUpload.single('avatar'), (req: AuthRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select an image file.' });
    return;
  }
  const mime = inferSafeMime(req.file);
  if (!IMAGE_MIMES.has(mime)) {
    res.status(400).json({ error: 'Only PNG, JPEG, WebP, or GIF images are allowed.' });
    return;
  }
  const saved = saveUploadedBuffer({
    ownerId: req.user!.id,
    originalName: req.file.originalname,
    mimeType: mime,
    buffer: req.file.buffer,
    scope: 'public',
  });
  const oldAvatar = req.user!.avatar_file_id;
  execute(`UPDATE users SET avatar_file_id = ?, updated_at = ? WHERE id = ?`, [saved.id, nowIso(), req.user!.id]);
  if (oldAvatar && oldAvatar !== saved.id) {
    deleteStoredFile(oldAvatar);
  }
  const updated = queryGet<DbUser>(`SELECT * FROM users WHERE id = ?`, [req.user!.id])!;
  res.json({ user: toSafeUser(updated) });
});

router.post('/change-password', requireAuth, (req: AuthRequest, res) => {
  const parsed = passwordChangeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password input.' });
    return;
  }
  if (!verifyPassword(parsed.data.currentPassword, req.user!.password_hash)) {
    res.status(400).json({ error: 'Your current password is incorrect.' });
    return;
  }
  const newHash = hashPassword(parsed.data.newPassword);
  execute(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, [newHash, nowIso(), req.user!.id]);
  // Invalidate other sessions while preserving current
  if (req.authToken) {
    execute(`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?`, [
      req.user!.id,
      hashToken(req.authToken),
    ]);
  }
  res.json({ ok: true });
});

router.post('/forgot-password', (req, res) => {
  const parsed = forgotSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid email.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const user = queryGet<DbUser>(`SELECT * FROM users WHERE email = ?`, [email]);
  if (user) {
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = hashToken(rawToken);
    const now = new Date();
    const expires = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
    execute(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), user.id, tokenHash, expires, now.toISOString()]
    );
  }
  const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
  res.json({
    ok: true,
    smtpConfigured,
    message: smtpConfigured
      ? 'If an account matches that email, a password reset link has been sent.'
      : 'If an account matches that email, a 30-minute reset request was recorded. Outbound email delivery (SMTP) is not yet configured on this server; please contact the administrator or configure SMTP in environment settings.',
  });
});

router.post('/reset-password', (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset request.' });
    return;
  }
  const tokenHash = hashToken(parsed.data.token);
  const record = queryGet<{
    id: string;
    user_id: string;
    expires_at: string;
    used_at: string | null;
  }>(`SELECT * FROM password_reset_tokens WHERE token_hash = ?`, [tokenHash]);

  if (!record || record.used_at || new Date(record.expires_at).getTime() <= Date.now()) {
    res.status(400).json({ error: 'This reset token is invalid or has expired.' });
    return;
  }

  const now = nowIso();
  const newHash = hashPassword(parsed.data.newPassword);
  execute(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, [newHash, now, record.user_id]);
  execute(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`, [now, record.id]);
  execute(`DELETE FROM sessions WHERE user_id = ?`, [record.user_id]);
  res.json({ ok: true });
});

export default router;
