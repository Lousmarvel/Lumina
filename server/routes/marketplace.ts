import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { execute, nowIso, queryAll, queryGet } from '../db.ts';
import { requireAdmin, requireAuth, type AuthRequest } from '../auth.ts';
import { validateExternalUrl } from '../storage.ts';

const router = Router();
router.use(requireAuth);

const tutorProfileSchema = z.object({
  headline: z.string().trim().min(4).max(120),
  bio: z.string().trim().min(20).max(2000),
  subjects: z.array(z.string().trim().min(1).max(60)).min(1).max(10),
  hourlyRate: z.number().min(0).max(1000),
  currency: z.enum(['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NGN']).optional().default('USD'),
  credentials: z.string().trim().max(500).optional().default(''),
  availabilityNote: z.string().trim().max(300).optional().default(''),
});

const bookingSchema = z.object({
  tutorProfileId: z.string().trim().min(1),
  subject: z.string().trim().min(2).max(80),
  scheduledStart: z.string().trim().min(8),
  durationMinutes: z.number().int().min(30).max(240).optional().default(60),
  notes: z.string().trim().max(1000).optional().default(''),
});

const paymentRequestSchema = z.object({
  amount: z.number().positive().max(10000),
  currency: z.enum(['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NGN']).optional().default('USD'),
  paymentUrl: z.string().trim().max(500).optional().default(''),
  instructions: z.string().trim().max(600).optional().default(''),
});

const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(800).optional().default(''),
});

function formatTutor(row: {
  id: string;
  user_id: string;
  headline: string;
  bio: string;
  subjects_json: string;
  hourly_rate: number;
  currency: string;
  credentials: string;
  availability_note: string;
  verification_status: string;
  verification_note: string;
  created_at: string;
  display_name: string;
  university: string;
  major: string;
  avatar_file_id: string | null;
}) {
  const agg = queryGet<{ avg_rating: number | null; review_count: number }>(
    `SELECT AVG(rating) AS avg_rating, COUNT(*) AS review_count FROM tutor_reviews WHERE tutor_profile_id = ?`,
    [row.id]
  );
  return {
    id: row.id,
    userId: row.user_id,
    displayName: row.display_name,
    university: row.university,
    major: row.major,
    avatarUrl: row.avatar_file_id ? `/api/files/${row.avatar_file_id}` : null,
    headline: row.headline,
    bio: row.bio,
    subjects: JSON.parse(row.subjects_json || '[]') as string[],
    hourlyRate: Number(row.hourly_rate),
    currency: row.currency,
    credentials: row.credentials,
    availabilityNote: row.availability_note,
    verificationStatus: row.verification_status,
    verificationNote: row.verification_note,
    avgRating: agg?.avg_rating ? Number(Number(agg.avg_rating).toFixed(1)) : null,
    reviewCount: Number(agg?.review_count || 0),
    createdAt: row.created_at,
  };
}

router.get('/tutors', (req: AuthRequest, res) => {
  const subject = String(req.query.subject || '').trim().toLowerCase();
  const q = String(req.query.q || '').trim().toLowerCase();
  const includePending = req.user!.role === 'admin' && req.query.scope === 'admin';

  const sql = includePending
    ? `SELECT t.*, u.display_name, u.university, u.major, u.avatar_file_id
       FROM tutor_profiles t
       INNER JOIN users u ON u.id = t.user_id
       ORDER BY t.created_at DESC`
    : `SELECT t.*, u.display_name, u.university, u.major, u.avatar_file_id
       FROM tutor_profiles t
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.verification_status = 'verified' OR t.user_id = ?
       ORDER BY t.verification_status DESC, t.created_at DESC`;

  const rows = includePending
    ? queryAll<Parameters<typeof formatTutor>[0]>(sql)
    : queryAll<Parameters<typeof formatTutor>[0]>(sql, [req.user!.id]);

  let tutors = rows.map(formatTutor);
  if (subject) {
    tutors = tutors.filter((t) => t.subjects.some((s) => s.toLowerCase().includes(subject)));
  }
  if (q) {
    tutors = tutors.filter(
      (t) =>
        t.displayName.toLowerCase().includes(q) ||
        t.headline.toLowerCase().includes(q) ||
        t.subjects.some((s) => s.toLowerCase().includes(q))
    );
  }

  const myProfile = queryGet<Parameters<typeof formatTutor>[0]>(
    `SELECT t.*, u.display_name, u.university, u.major, u.avatar_file_id
     FROM tutor_profiles t
     INNER JOIN users u ON u.id = t.user_id
     WHERE t.user_id = ?`,
    [req.user!.id]
  );

  res.json({
    tutors,
    myProfile: myProfile ? formatTutor(myProfile) : null,
  });
});

router.post('/profile', (req: AuthRequest, res) => {
  const parsed = tutorProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid tutor profile.' });
    return;
  }

  const existing = queryGet<{ id: string; verification_status: string }>(
    `SELECT id, verification_status FROM tutor_profiles WHERE user_id = ?`,
    [req.user!.id]
  );
  const now = nowIso();

  if (existing) {
    execute(
      `UPDATE tutor_profiles
       SET headline = ?, bio = ?, subjects_json = ?, hourly_rate = ?, currency = ?, credentials = ?, availability_note = ?, updated_at = ?
       WHERE id = ?`,
      [
        parsed.data.headline,
        parsed.data.bio,
        JSON.stringify(parsed.data.subjects),
        parsed.data.hourlyRate,
        parsed.data.currency,
        parsed.data.credentials,
        parsed.data.availabilityNote,
        now,
        existing.id,
      ]
    );
  } else {
    const id = crypto.randomUUID();
    execute(
      `INSERT INTO tutor_profiles (id, user_id, headline, bio, subjects_json, hourly_rate, currency, credentials, availability_note, verification_status, verification_note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?)`,
      [
        id,
        req.user!.id,
        parsed.data.headline,
        parsed.data.bio,
        JSON.stringify(parsed.data.subjects),
        parsed.data.hourlyRate,
        parsed.data.currency,
        parsed.data.credentials,
        parsed.data.availabilityNote,
        now,
        now,
      ]
    );
    if (req.user!.role === 'student') {
      execute(`UPDATE users SET role = 'tutor', updated_at = ? WHERE id = ?`, [now, req.user!.id]);
    }
  }

  const row = queryGet<Parameters<typeof formatTutor>[0]>(
    `SELECT t.*, u.display_name, u.university, u.major, u.avatar_file_id
     FROM tutor_profiles t
     INNER JOIN users u ON u.id = t.user_id
     WHERE t.user_id = ?`,
    [req.user!.id]
  )!;

  res.json({ profile: formatTutor(row) });
});

router.post('/tutors/:id/verify', requireAdmin, (req: AuthRequest, res) => {
  const status = String(req.body?.status || '');
  const note = String(req.body?.note || '').trim().slice(0, 300);
  if (status !== 'verified' && status !== 'pending' && status !== 'rejected') {
    res.status(400).json({ error: 'Invalid verification status.' });
    return;
  }
  const existing = queryGet<{ id: string }>(`SELECT id FROM tutor_profiles WHERE id = ?`, [req.params.id]);
  if (!existing) {
    res.status(404).json({ error: 'Tutor profile not found.' });
    return;
  }
  execute(
    `UPDATE tutor_profiles SET verification_status = ?, verification_note = ?, updated_at = ? WHERE id = ?`,
    [status, note, nowIso(), existing.id]
  );
  res.json({ ok: true });
});

router.get('/tutors/:id/reviews', (req: AuthRequest, res) => {
  const rows = queryAll<{
    id: string;
    rating: number;
    comment: string;
    created_at: string;
    student_name: string;
  }>(
    `SELECT r.id, r.rating, r.comment, r.created_at, u.display_name AS student_name
     FROM tutor_reviews r
     INNER JOIN users u ON u.id = r.student_id
     WHERE r.tutor_profile_id = ?
     ORDER BY r.created_at DESC`,
    [req.params.id]
  );
  res.json({
    reviews: rows.map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      studentName: r.student_name,
      createdAt: r.created_at,
    })),
  });
});

router.get('/bookings', (req: AuthRequest, res) => {
  const rows = queryAll<{
    id: string;
    student_id: string;
    tutor_profile_id: string;
    tutor_user_id: string;
    subject: string;
    scheduled_start: string;
    duration_minutes: number;
    notes: string;
    meeting_url: string;
    status: string;
    created_at: string;
    student_name: string;
    tutor_name: string;
    hourly_rate: number;
    currency: string;
  }>(
    `SELECT b.*, su.display_name AS student_name, tu.display_name AS tutor_name,
            tp.hourly_rate, tp.currency
     FROM tutor_bookings b
     INNER JOIN users su ON su.id = b.student_id
     INNER JOIN users tu ON tu.id = b.tutor_user_id
     INNER JOIN tutor_profiles tp ON tp.id = b.tutor_profile_id
     WHERE b.student_id = ? OR b.tutor_user_id = ?
     ORDER BY b.scheduled_start DESC`,
    [req.user!.id, req.user!.id]
  );

  const bookings = rows.map((b) => {
    const payments = queryAll<{
      id: string;
      amount: number;
      currency: string;
      payment_url: string;
      instructions: string;
      status: string;
      paid_at: string | null;
      created_at: string;
    }>(`SELECT * FROM payment_requests WHERE booking_id = ? ORDER BY created_at DESC`, [b.id]);
    const review = queryGet<{ id: string; rating: number; comment: string }>(
      `SELECT id, rating, comment FROM tutor_reviews WHERE booking_id = ?`,
      [b.id]
    );
    return {
      id: b.id,
      studentId: b.student_id,
      studentName: b.student_name,
      tutorProfileId: b.tutor_profile_id,
      tutorUserId: b.tutor_user_id,
      tutorName: b.tutor_name,
      isTutorView: b.tutor_user_id === req.user!.id,
      subject: b.subject,
      scheduledStart: b.scheduled_start,
      durationMinutes: b.duration_minutes,
      estimatedAmount: Number(((Number(b.hourly_rate) * b.duration_minutes) / 60).toFixed(2)),
      currency: b.currency,
      notes: b.notes,
      meetingUrl: b.meeting_url,
      status: b.status,
      payments: payments.map((p) => ({
        id: p.id,
        amount: Number(p.amount),
        currency: p.currency,
        paymentUrl: p.payment_url,
        instructions: p.instructions,
        status: p.status,
        paidAt: p.paid_at,
        createdAt: p.created_at,
      })),
      review: review || null,
      createdAt: b.created_at,
    };
  });

  res.json({ bookings });
});

router.post('/bookings', (req: AuthRequest, res) => {
  const parsed = bookingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid booking request.' });
    return;
  }

  const tutor = queryGet<{ id: string; user_id: string; verification_status: string }>(
    `SELECT id, user_id, verification_status FROM tutor_profiles WHERE id = ?`,
    [parsed.data.tutorProfileId]
  );
  if (!tutor || tutor.verification_status !== 'verified') {
    res.status(404).json({ error: 'Selected tutor is not available for bookings.' });
    return;
  }
  if (tutor.user_id === req.user!.id) {
    res.status(400).json({ error: 'You cannot book a session with yourself.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  execute(
    `INSERT INTO tutor_bookings (id, student_id, tutor_profile_id, tutor_user_id, subject, scheduled_start, duration_minutes, notes, meeting_url, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', 'requested', ?, ?)`,
    [
      id,
      req.user!.id,
      tutor.id,
      tutor.user_id,
      parsed.data.subject,
      parsed.data.scheduledStart,
      parsed.data.durationMinutes,
      parsed.data.notes,
      now,
      now,
    ]
  );

  res.status(201).json({ bookingId: id });
});

router.patch('/bookings/:id', (req: AuthRequest, res) => {
  const booking = queryGet<{ id: string; student_id: string; tutor_user_id: string }>(
    `SELECT id, student_id, tutor_user_id FROM tutor_bookings WHERE id = ?`,
    [req.params.id]
  );
  if (!booking) {
    res.status(404).json({ error: 'Booking not found.' });
    return;
  }
  const isParticipant = booking.student_id === req.user!.id || booking.tutor_user_id === req.user!.id;
  if (!isParticipant) {
    res.status(403).json({ error: 'Not authorized to update this booking.' });
    return;
  }

  const status = req.body?.status;
  if (status) {
    const allowed = new Set(['requested', 'confirmed', 'completed', 'cancelled']);
    if (!allowed.has(status)) {
      res.status(400).json({ error: 'Invalid booking status.' });
      return;
    }
    if ((status === 'confirmed' || status === 'completed') && booking.tutor_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Only the tutor can confirm or mark a session completed.' });
      return;
    }
    execute(`UPDATE tutor_bookings SET status = ?, updated_at = ? WHERE id = ?`, [
      status,
      nowIso(),
      booking.id,
    ]);
  }

  if (typeof req.body?.meetingUrl === 'string') {
    try {
      const safeUrl = validateExternalUrl(req.body.meetingUrl);
      execute(`UPDATE tutor_bookings SET meeting_url = ?, updated_at = ? WHERE id = ?`, [
        safeUrl,
        nowIso(),
        booking.id,
      ]);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid meeting URL.' });
      return;
    }
  }

  res.json({ ok: true });
});

router.post('/bookings/:id/payment-request', (req: AuthRequest, res) => {
  const parsed = paymentRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment request.' });
    return;
  }
  const booking = queryGet<{ id: string; student_id: string; tutor_user_id: string }>(
    `SELECT id, student_id, tutor_user_id FROM tutor_bookings WHERE id = ?`,
    [req.params.id]
  );
  if (!booking || booking.tutor_user_id !== req.user!.id) {
    res.status(403).json({ error: 'Only the assigned tutor can send a payment request.' });
    return;
  }

  let safeUrl = '';
  try {
    safeUrl = validateExternalUrl(parsed.data.paymentUrl);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid payment link.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  execute(
    `INSERT INTO payment_requests (id, booking_id, tutor_user_id, student_id, amount, currency, payment_url, instructions, status, paid_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'requested', NULL, ?, ?)`,
    [
      id,
      booking.id,
      booking.tutor_user_id,
      booking.student_id,
      parsed.data.amount,
      parsed.data.currency,
      safeUrl,
      parsed.data.instructions,
      now,
      now,
    ]
  );

  res.status(201).json({ paymentRequestId: id });
});

router.patch('/payments/:paymentId', (req: AuthRequest, res) => {
  const pr = queryGet<{ id: string; student_id: string; tutor_user_id: string }>(
    `SELECT id, student_id, tutor_user_id FROM payment_requests WHERE id = ?`,
    [req.params.paymentId]
  );
  if (!pr || (pr.student_id !== req.user!.id && pr.tutor_user_id !== req.user!.id)) {
    res.status(403).json({ error: 'Not authorized to update this payment request.' });
    return;
  }
  const status = String(req.body?.status || '');
  if (status !== 'requested' && status !== 'paid' && status !== 'refunded') {
    res.status(400).json({ error: 'Invalid payment status.' });
    return;
  }
  const now = nowIso();
  execute(
    `UPDATE payment_requests SET status = ?, paid_at = ?, updated_at = ? WHERE id = ?`,
    [status, status === 'paid' ? now : null, now, pr.id]
  );
  res.json({ ok: true });
});

router.post('/bookings/:id/review', (req: AuthRequest, res) => {
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a rating from 1 to 5.' });
    return;
  }
  const booking = queryGet<{ id: string; student_id: string; tutor_profile_id: string; status: string }>(
    `SELECT id, student_id, tutor_profile_id, status FROM tutor_bookings WHERE id = ?`,
    [req.params.id]
  );
  if (!booking || booking.student_id !== req.user!.id) {
    res.status(403).json({ error: 'Only the student who booked this session can leave a review.' });
    return;
  }
  if (booking.status !== 'completed') {
    res.status(400).json({ error: 'Reviews can be submitted after a session is marked completed.' });
    return;
  }
  const existing = queryGet(`SELECT 1 FROM tutor_reviews WHERE booking_id = ?`, [booking.id]);
  if (existing) {
    res.status(409).json({ error: 'You have already reviewed this session.' });
    return;
  }
  execute(
    `INSERT INTO tutor_reviews (id, booking_id, tutor_profile_id, student_id, rating, comment, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [crypto.randomUUID(), booking.id, booking.tutor_profile_id, req.user!.id, parsed.data.rating, parsed.data.comment, nowIso()]
  );
  res.status(201).json({ ok: true });
});

// Student-tutor DM message history (room_id is booking id)
router.get('/bookings/:id/messages', (req: AuthRequest, res) => {
  const booking = queryGet<{ id: string; student_id: string; tutor_user_id: string }>(
    `SELECT id, student_id, tutor_user_id FROM tutor_bookings WHERE id = ?`,
    [req.params.id]
  );
  if (!booking || (booking.student_id !== req.user!.id && booking.tutor_user_id !== req.user!.id)) {
    res.status(403).json({ error: 'Not authorized to view this conversation.' });
    return;
  }
  const rows = queryAll<{
    id: string;
    sender_id: string;
    body: string;
    created_at: string;
    sender_name: string;
  }>(
    `SELECT m.id, m.sender_id, m.body, m.created_at, u.display_name AS sender_name
     FROM chat_messages m
     INNER JOIN users u ON u.id = m.sender_id
     WHERE m.room_type = 'booking' AND m.room_id = ?
     ORDER BY m.created_at ASC
     LIMIT 200`,
    [booking.id]
  );
  res.json({
    messages: rows.map((m) => ({
      id: m.id,
      roomType: 'booking',
      roomId: booking.id,
      senderId: m.sender_id,
      senderName: m.sender_name,
      body: m.body,
      createdAt: m.created_at,
    })),
  });
});

export default router;
