import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { execute, nowIso, queryAll, queryGet, todayDateString } from '../db.ts';
import { requireAuth, touchUserStreak, type AuthRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth);

const sessionSchema = z.object({
  module: z.enum(['dashboard', 'documents', 'tutor', 'voice', 'flashcards', 'exams', 'community', 'marketplace']),
  subject: z.string().trim().max(80).optional().default('General'),
  durationSeconds: z.number().int().min(10).max(7200),
});

router.post('/study-time', (req: AuthRequest, res) => {
  const parsed = sessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid study session payload.' });
    return;
  }
  const today = todayDateString();
  execute(
    `INSERT INTO study_sessions (id, user_id, module, subject, duration_seconds, study_date, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [crypto.randomUUID(), req.user!.id, parsed.data.module, parsed.data.subject, parsed.data.durationSeconds, today, nowIso()]
  );
  if (parsed.data.durationSeconds >= 30) {
    touchUserStreak(req.user!.id, today);
  }
  res.json({ ok: true });
});

router.get('/summary', (req: AuthRequest, res) => {
  const uid = req.user!.id;
  const now = nowIso();
  const today = todayDateString();

  // Today's study minutes
  const todaySec =
    queryGet<{ sec: number | null }>(
      `SELECT SUM(duration_seconds) AS sec FROM study_sessions WHERE user_id = ? AND study_date = ?`,
      [uid, today]
    )?.sec || 0;

  // Last 7 days study time
  const dailyMap = new Map<string, number>();
  const last7Days: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    last7Days.push(d);
    dailyMap.set(d, 0);
  }
  const weekRows = queryAll<{ study_date: string; sec: number }>(
    `SELECT study_date, SUM(duration_seconds) AS sec
     FROM study_sessions
     WHERE user_id = ? AND study_date >= ?
     GROUP BY study_date`,
    [uid, last7Days[0]]
  );
  for (const r of weekRows) {
    dailyMap.set(r.study_date, Math.round(Number(r.sec || 0) / 60));
  }
  const weeklyStudy = last7Days.map((date) => ({
    date,
    label: new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short' }),
    minutes: dailyMap.get(date) || 0,
  }));

  // Documents count
  const docCount = queryGet<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM documents WHERE owner_id = ?`, [uid])?.cnt || 0;

  // Flashcards progress
  const cardStats = queryGet<{ total: number; mastered: number; due: number }>(
    `SELECT
       COUNT(f.id) AS total,
       SUM(CASE WHEN f.mastered = 1 THEN 1 ELSE 0 END) AS mastered,
       SUM(CASE WHEN f.next_review_at <= ? THEN 1 ELSE 0 END) AS due
     FROM flashcards f
     INNER JOIN flashcard_decks d ON d.id = f.deck_id
     WHERE d.owner_id = ?`,
    [now, uid]
  );

  // Graded exams performance
  const gradedExams = queryAll<{
    id: string;
    title: string;
    subject: string;
    percentage: number;
    weak_topics_json: string;
    submitted_at: string;
  }>(
    `SELECT id, title, subject, percentage, weak_topics_json, submitted_at
     FROM exams
     WHERE owner_id = ? AND status = 'graded'
     ORDER BY submitted_at ASC`,
    [uid]
  );

  const avgQuizScore =
    gradedExams.length > 0
      ? Math.round(gradedExams.reduce((s, e) => s + Number(e.percentage || 0), 0) / gradedExams.length)
      : null;

  // Subject breakdown from exams, docs, and decks
  const subjectMap = new Map<string, { subject: string; avgScore: number | null; scoreSum: number; scoreCnt: number; cardCount: number; docCount: number }>();
  const touchSubject = (raw: string) => {
    const key = raw.trim() || 'General';
    if (!subjectMap.has(key)) {
      subjectMap.set(key, { subject: key, avgScore: null, scoreSum: 0, scoreCnt: 0, cardCount: 0, docCount: 0 });
    }
    return subjectMap.get(key)!;
  };

  for (const e of gradedExams) {
    const item = touchSubject(e.subject);
    item.scoreSum += Number(e.percentage || 0);
    item.scoreCnt += 1;
    item.avgScore = Math.round(item.scoreSum / item.scoreCnt);
  }
  for (const d of queryAll<{ subject: string; cnt: number }>(
    `SELECT subject, COUNT(*) AS cnt FROM documents WHERE owner_id = ? GROUP BY subject`,
    [uid]
  )) {
    touchSubject(d.subject).docCount += Number(d.cnt || 0);
  }
  for (const d of queryAll<{ subject: string; cnt: number }>(
    `SELECT d.subject, COUNT(f.id) AS cnt
     FROM flashcard_decks d
     LEFT JOIN flashcards f ON f.deck_id = d.id
     WHERE d.owner_id = ?
     GROUP BY d.subject`,
    [uid]
  )) {
    touchSubject(d.subject).cardCount += Number(d.cnt || 0);
  }

  // Weak topics frequency from graded exams
  const weakTopicCounts = new Map<string, number>();
  for (const e of gradedExams) {
    const topics = JSON.parse(e.weak_topics_json || '[]') as string[];
    for (const t of topics) {
      const clean = t.trim();
      if (clean) weakTopicCounts.set(clean, (weakTopicCounts.get(clean) || 0) + 1);
    }
  }
  const weakTopics = Array.from(weakTopicCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([topic, count]) => ({ topic, count }));

  // Upcoming tutoring bookings
  const upcomingSessions = queryAll<{
    id: string;
    subject: string;
    scheduled_start: string;
    duration_minutes: number;
    status: string;
    meeting_url: string;
    other_name: string;
    is_tutor: number;
  }>(
    `SELECT b.id, b.subject, b.scheduled_start, b.duration_minutes, b.status, b.meeting_url,
            CASE WHEN b.tutor_user_id = ? THEN su.display_name ELSE tu.display_name END AS other_name,
            CASE WHEN b.tutor_user_id = ? THEN 1 ELSE 0 END AS is_tutor
     FROM tutor_bookings b
     INNER JOIN users su ON su.id = b.student_id
     INNER JOIN users tu ON tu.id = b.tutor_user_id
     WHERE (b.student_id = ? OR b.tutor_user_id = ?)
       AND b.status IN ('requested', 'confirmed')
     ORDER BY b.scheduled_start ASC
     LIMIT 6`,
    [uid, uid, uid, uid]
  ).map((b) => ({
    id: b.id,
    subject: b.subject,
    scheduledStart: b.scheduled_start,
    durationMinutes: b.duration_minutes,
    status: b.status,
    meetingUrl: b.meeting_url,
    withName: b.other_name,
    isTutor: Boolean(b.is_tutor),
  }));

  // Honest personalized recommendations derived purely from real user data
  const recommendations: { title: string; detail: string; action: string; view: string }[] = [];
  const dueCards = Number(cardStats?.due || 0);
  if (Number(docCount) === 0) {
    recommendations.push({
      title: 'Upload your first lecture document',
      detail: 'Add a PDF or markdown notes to generate summaries, page-cited answers, flashcards, and practice exams.',
      action: 'Open Documents',
      view: 'documents',
    });
  }
  if (dueCards > 0) {
    recommendations.push({
      title: `Review ${dueCards} due flashcard${dueCards === 1 ? '' : 's'}`,
      detail: 'Clearing your spaced-repetition queue today strengthens long-term recall before exam week.',
      action: 'Review Cards',
      view: 'flashcards',
    });
  }
  if (weakTopics.length > 0) {
    recommendations.push({
      title: `Revisit ${weakTopics[0].topic}`,
      detail: 'This area appeared as a weak spot in your recent graded examination. Walk through it step by step with the AI Tutor.',
      action: 'Ask AI Tutor',
      view: 'tutor',
    });
  }
  if (Number(docCount) > 0 && Number(cardStats?.total || 0) === 0) {
    recommendations.push({
      title: 'Turn your uploaded notes into flashcards',
      detail: 'Auto-generate an SM-2 deck directly from your document library to start tracking mastery.',
      action: 'Create Deck',
      view: 'flashcards',
    });
  }
  if (Number(docCount) > 0 && gradedExams.length === 0) {
    recommendations.push({
      title: 'Take a diagnostic practice exam',
      detail: 'Generate multiple-choice and theory questions to identify weak academic areas early.',
      action: 'Start Exam',
      view: 'exams',
    });
  }

  res.json({
    todayMinutes: Math.round(Number(todaySec) / 60),
    weeklyStudy,
    streakCount: req.user!.streak_count,
    longestStreak: req.user!.longest_streak,
    documentCount: Number(docCount),
    flashcards: {
      total: Number(cardStats?.total || 0),
      mastered: Number(cardStats?.mastered || 0),
      due: dueCards,
    },
    exams: {
      completedCount: gradedExams.length,
      averageScore: avgQuizScore,
      trend: gradedExams.slice(-8).map((e) => ({
        id: e.id,
        title: e.title.slice(0, 22),
        subject: e.subject,
        percentage: e.percentage,
        date: e.submitted_at ? e.submitted_at.slice(5, 10) : '',
      })),
    },
    subjectPerformance: Array.from(subjectMap.values()),
    weakTopics,
    upcomingSessions,
    recommendations: recommendations.slice(0, 4),
  });
});

export default router;
