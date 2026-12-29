import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { execute, queryGet, nowIso } from './db.ts';

export const SESSION_COOKIE_NAME = 'lumina_session';
const SESSION_DAYS = 30;
const INITIAL_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'lousmarvel338@gmail.com').trim().toLowerCase();

export interface DbUser {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  role: string;
  university: string;
  major: string;
  study_year: string;
  knowledge_level: string;
  bio: string;
  avatar_file_id: string | null;
  streak_count: number;
  longest_streak: number;
  last_study_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  university: string;
  major: string;
  studyYear: string;
  knowledgeLevel: string;
  bio: string;
  avatarUrl: string | null;
  streakCount: number;
  longestStreak: number;
  lastStudyDate: string | null;
  createdAt: string;
}

export function toSafeUser(u: DbUser): SafeUser {
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    role: u.role,
    university: u.university,
    major: u.major,
    studyYear: u.study_year,
    knowledgeLevel: u.knowledge_level,
    bio: u.bio,
    avatarUrl: u.avatar_file_id ? `/api/files/${u.avatar_file_id}` : null,
    streakCount: u.streak_count,
    longestStreak: u.longest_streak,
    lastStudyDate: u.last_study_date,
    createdAt: u.created_at,
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function isInitialAdminEmail(email: string): boolean {
  return Boolean(INITIAL_ADMIN_EMAIL) && email.trim().toLowerCase() === INITIAL_ADMIN_EMAIL;
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const expiresAt = expires.toISOString();
  execute(
    `INSERT INTO sessions (id, token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`,
    [crypto.randomUUID(), tokenHash, userId, expiresAt, now.toISOString()]
  );
  return { token, expiresAt };
}

export function revokeSessionByToken(token: string | null): void {
  if (!token) return;
  execute(`DELETE FROM sessions WHERE token_hash = ?`, [hashToken(token)]);
}

function isRequestHttps(req: Request): boolean {
  if (req.secure) return true;
  const xfProto = req.headers['x-forwarded-proto'];
  if (typeof xfProto === 'string') {
    return xfProto.split(',')[0].trim() === 'https';
  }
  return false;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  const secure = isRequestHttps(req);
  const attrs = secure
    ? `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`
    : `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Lax`;
  res.setHeader('Set-Cookie', attrs);
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isRequestHttps(req);
  const attrs = secure
    ? `${SESSION_COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`
    : `${SESSION_COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax`;
  res.setHeader('Set-Cookie', attrs);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function extractTokenFromHeaders(headers: {
  authorization?: string;
  cookie?: string;
}): { token: string | null; viaCookie: boolean } {
  const auth = headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer) return { token: bearer, viaCookie: false };
  }
  const cookies = parseCookies(headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

export function getUserByToken(token: string | null): DbUser | null {
  if (!token) return null;
  const row = queryGet<DbUser & { session_expires_at: string }>(
    `SELECT u.*, s.expires_at AS session_expires_at
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    [hashToken(token)]
  );
  if (!row) return null;
  if (new Date(row.session_expires_at).getTime() <= Date.now()) {
    execute(`DELETE FROM sessions WHERE token_hash = ?`, [hashToken(token)]);
    return null;
  }
  return row;
}

export interface AuthRequest extends Request {
  user?: DbUser;
  authToken?: string;
  authViaCookie?: boolean;
}

function isStateChanging(method: string): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
}

function verifyCsrf(req: Request): boolean {
  const customHeader = req.headers['x-requested-with'];
  if (customHeader === 'LuminaStudy') return true;
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    try {
      const originHost = new URL(origin).host;
      const reqHost = (typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0].trim()
        : req.headers.host) || '';
      if (originHost && reqHost && originHost === reqHost) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractTokenFromHeaders({
    authorization: req.headers.authorization,
    cookie: req.headers.cookie,
  });
  const user = getUserByToken(token);
  if (!user || !token) {
    res.status(401).json({ error: 'Please sign in to continue.' });
    return;
  }
  if (viaCookie && isStateChanging(req.method) && !verifyCsrf(req)) {
    res.status(403).json({ error: 'Request origin could not be verified.' });
    return;
  }
  req.user = user;
  req.authToken = token;
  req.authViaCookie = viaCookie;
  next();
}

export function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractTokenFromHeaders({
    authorization: req.headers.authorization,
    cookie: req.headers.cookie,
  });
  const user = getUserByToken(token);
  if (user && token) {
    req.user = user;
    req.authToken = token;
    req.authViaCookie = viaCookie;
  }
  next();
}

export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator access required.' });
    return;
  }
  next();
}

export function touchUserStreak(userId: string, studyDate: string): void {
  const user = queryGet<DbUser>(`SELECT * FROM users WHERE id = ?`, [userId]);
  if (!user) return;
  if (user.last_study_date === studyDate) return;

  let nextStreak = 1;
  if (user.last_study_date) {
    const prev = new Date(`${user.last_study_date}T00:00:00Z`);
    const curr = new Date(`${studyDate}T00:00:00Z`);
    const diffDays = Math.round((curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays === 1) {
      nextStreak = (user.streak_count || 0) + 1;
    } else if (diffDays <= 0) {
      nextStreak = user.streak_count || 1;
    }
  }
  const longest = Math.max(user.longest_streak || 0, nextStreak);
  execute(
    `UPDATE users SET streak_count = ?, longest_streak = ?, last_study_date = ?, updated_at = ? WHERE id = ?`,
    [nextStreak, longest, studyDate, nowIso(), userId]
  );
}
