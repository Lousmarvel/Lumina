import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { execute, nowIso, queryAll, queryGet, runTransaction, todayDateString } from '../db.ts';
import { requireAuth, touchUserStreak, type AuthRequest } from '../auth.ts';
import { buildDocumentOverviewExcerpt } from '../pdf.ts';
import { extractGeminiError, generateExamQuestions, gradeExamSubmission } from '../gemini.ts';

const router = Router();
router.use(requireAuth);

const generateExamSchema = z.object({
  title: z.string().trim().min(2).max(140),
  subject: z.string().trim().max(80).optional().default('General'),
  documentId: z.string().trim().optional().nullable(),
  topicFocus: z.string().trim().max(260).optional().default(''),
  difficulty: z.enum(['foundational', 'intermediate', 'advanced']).optional().default('intermediate'),
  mcqCount: z.number().int().min(0).max(15).optional().default(5),
  theoryCount: z.number().int().min(0).max(8).optional().default(2),
  timeLimitMinutes: z.number().int().min(0).max(180).optional().default(0),
});

const submitSchema = z.object({
  answers: z.record(z.string(), z.string()),
});

router.get('/', (req: AuthRequest, res) => {
  const rows = queryAll<{
    id: string;
    document_id: string | null;
    title: string;
    subject: string;
    difficulty: string;
    status: string;
    total_points: number;
    earned_points: number;
    percentage: number;
    weak_topics_json: string;
    time_limit_minutes: number;
    submitted_at: string | null;
    created_at: string;
  }>(`SELECT * FROM exams WHERE owner_id = ? ORDER BY created_at DESC`, [req.user!.id]);

  res.json({
    exams: rows.map((e) => {
      const qCount = queryGet<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM exam_questions WHERE exam_id = ?`, [e.id])?.cnt || 0;
      return {
        id: e.id,
        documentId: e.document_id,
        title: e.title,
        subject: e.subject,
        difficulty: e.difficulty,
        status: e.status,
        totalPoints: e.total_points,
        earnedPoints: e.earned_points,
        percentage: e.percentage,
        questionCount: qCount,
        weakTopics: JSON.parse(e.weak_topics_json || '[]') as string[],
        timeLimitMinutes: e.time_limit_minutes,
        submittedAt: e.submitted_at,
        createdAt: e.created_at,
      };
    }),
  });
});

router.post('/generate', async (req: AuthRequest, res) => {
  const parsed = generateExamSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid exam configuration.' });
    return;
  }
  if (parsed.data.mcqCount + parsed.data.theoryCount < 1) {
    res.status(400).json({ error: 'Please include at least 1 multiple-choice or theory question.' });
    return;
  }

  let excerpt: string | undefined;
  let validDocId: string | null = null;
  let effectiveSubject = parsed.data.subject;

  if (parsed.data.documentId) {
    const doc = queryGet<{ id: string; subject: string }>(
      `SELECT id, subject FROM documents WHERE id = ? AND owner_id = ?`,
      [parsed.data.documentId, req.user!.id]
    );
    if (!doc) {
      res.status(404).json({ error: 'Selected document not found.' });
      return;
    }
    validDocId = doc.id;
    if (!effectiveSubject || effectiveSubject === 'General') effectiveSubject = doc.subject;
    const pages = queryAll<{ page_number: number; content: string }>(
      `SELECT page_number, content FROM document_pages WHERE document_id = ? ORDER BY page_number ASC`,
      [doc.id]
    );
    excerpt = buildDocumentOverviewExcerpt(pages.map((p) => ({ pageNumber: p.page_number, text: p.content })), 28000);
  }

  try {
    const questions = await generateExamQuestions({
      title: parsed.data.title,
      subject: effectiveSubject,
      difficulty: parsed.data.difficulty,
      mcqCount: parsed.data.mcqCount,
      theoryCount: parsed.data.theoryCount,
      excerpt,
      topicFocus: parsed.data.topicFocus,
    });
    if (questions.length === 0) {
      res.status(502).json({ error: 'Could not generate exam questions. Please try again.' });
      return;
    }

    const totalPoints = questions.reduce((sum, q) => sum + q.maxPoints, 0);
    const examId = crypto.randomUUID();
    const now = nowIso();

    runTransaction(() => {
      execute(
        `INSERT INTO exams (id, owner_id, document_id, title, subject, difficulty, status, total_points, earned_points, percentage, weak_topics_json, summary_feedback, time_limit_minutes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'in_progress', ?, 0, 0, '[]', '', ?, ?)`,
        [
          examId,
          req.user!.id,
          validDocId,
          parsed.data.title,
          effectiveSubject,
          parsed.data.difficulty,
          totalPoints,
          parsed.data.timeLimitMinutes,
          now,
        ]
      );
      questions.forEach((q, idx) => {
        execute(
          `INSERT INTO exam_questions (id, exam_id, order_index, question_type, topic, prompt, options_json, correct_answer, rubric, source_page, max_points, user_answer, earned_points, is_correct, feedback)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, NULL, '')`,
          [
            crypto.randomUUID(),
            examId,
            idx + 1,
            q.questionType,
            q.topic,
            q.prompt,
            JSON.stringify(q.options),
            q.correctAnswer,
            q.rubric,
            q.sourcePage,
            q.maxPoints,
          ]
        );
      });
    });

    res.status(201).json({ examId });
  } catch (err) {
    const mapped = extractGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

router.get('/:id', (req: AuthRequest, res) => {
  const exam = queryGet<{
    id: string;
    document_id: string | null;
    title: string;
    subject: string;
    difficulty: string;
    status: string;
    total_points: number;
    earned_points: number;
    percentage: number;
    weak_topics_json: string;
    summary_feedback: string;
    time_limit_minutes: number;
    submitted_at: string | null;
    created_at: string;
  }>(`SELECT * FROM exams WHERE id = ? AND owner_id = ?`, [req.params.id, req.user!.id]);

  if (!exam) {
    res.status(404).json({ error: 'Exam not found.' });
    return;
  }

  const questions = queryAll<{
    id: string;
    order_index: number;
    question_type: string;
    topic: string;
    prompt: string;
    options_json: string;
    correct_answer: string;
    rubric: string;
    source_page: number | null;
    max_points: number;
    user_answer: string;
    earned_points: number;
    is_correct: number | null;
    feedback: string;
  }>(`SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY order_index ASC`, [exam.id]);

  const isGraded = exam.status === 'graded';

  res.json({
    exam: {
      id: exam.id,
      documentId: exam.document_id,
      title: exam.title,
      subject: exam.subject,
      difficulty: exam.difficulty,
      status: exam.status,
      totalPoints: exam.total_points,
      earnedPoints: exam.earned_points,
      percentage: exam.percentage,
      weakTopics: JSON.parse(exam.weak_topics_json || '[]') as string[],
      summaryFeedback: exam.summary_feedback,
      timeLimitMinutes: exam.time_limit_minutes,
      submittedAt: exam.submitted_at,
      createdAt: exam.created_at,
      questions: questions.map((q) => ({
        id: q.id,
        orderIndex: q.order_index,
        questionType: q.question_type,
        topic: q.topic,
        prompt: q.prompt,
        options: JSON.parse(q.options_json || '[]') as string[],
        // Only reveal answers/rubrics after grading to preserve exam integrity
        correctAnswer: isGraded ? q.correct_answer : undefined,
        rubric: isGraded ? q.rubric : undefined,
        sourcePage: q.source_page,
        maxPoints: q.max_points,
        userAnswer: q.user_answer,
        earnedPoints: q.earned_points,
        isCorrect: q.is_correct === null ? null : Boolean(q.is_correct),
        feedback: q.feedback,
      })),
    },
  });
});

router.post('/:id/submit', async (req: AuthRequest, res) => {
  const parsed = submitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid submission payload.' });
    return;
  }

  const exam = queryGet<{ id: string; title: string; subject: string; status: string; total_points: number }>(
    `SELECT id, title, subject, status, total_points FROM exams WHERE id = ? AND owner_id = ?`,
    [req.params.id, req.user!.id]
  );
  if (!exam) {
    res.status(404).json({ error: 'Exam not found.' });
    return;
  }
  if (exam.status === 'graded') {
    res.status(409).json({ error: 'This examination has already been submitted and graded.' });
    return;
  }

  const questions = queryAll<{
    id: string;
    question_type: string;
    topic: string;
    prompt: string;
    correct_answer: string;
    rubric: string;
    max_points: number;
  }>(`SELECT id, question_type, topic, prompt, correct_answer, rubric, max_points FROM exam_questions WHERE exam_id = ? ORDER BY order_index ASC`, [
    exam.id,
  ]);

  const gradingPayload = questions.map((q) => {
    const userAnswer = String(parsed.data.answers[q.id] || '').trim();
    const isCorrectMcq =
      q.question_type === 'mcq'
        ? userAnswer.toLowerCase() === q.correct_answer.trim().toLowerCase()
        : undefined;
    return {
      id: q.id,
      questionType: q.question_type,
      topic: q.topic,
      prompt: q.prompt,
      correctAnswer: q.correct_answer,
      rubric: q.rubric,
      userAnswer,
      maxPoints: q.max_points,
      isCorrectMcq,
    };
  });

  try {
    const result = await gradeExamSubmission({
      title: exam.title,
      items: gradingPayload,
    });

    const gradeMap = new Map(result.grades.map((g) => [g.id, g]));
    let totalEarned = 0;

    runTransaction(() => {
      for (const item of gradingPayload) {
        const aiGrade = gradeMap.get(item.id);
        let earned = 0;
        let isCorrect = false;
        let feedback = aiGrade?.feedback || '';

        if (item.questionType === 'mcq') {
          isCorrect = Boolean(item.isCorrectMcq);
          earned = isCorrect ? item.maxPoints : 0;
          if (!feedback) {
            feedback = isCorrect
              ? `Correct — "${item.correctAnswer}".`
              : `Incorrect. The correct answer is "${item.correctAnswer}".`;
          }
        } else {
          earned = Math.max(0, Math.min(item.maxPoints, Number(aiGrade?.earnedPoints ?? 0)));
          isCorrect = earned >= item.maxPoints * 0.6;
        }
        totalEarned += earned;
        execute(
          `UPDATE exam_questions SET user_answer = ?, earned_points = ?, is_correct = ?, feedback = ? WHERE id = ?`,
          [item.userAnswer, earned, isCorrect ? 1 : 0, feedback, item.id]
        );
      }

      const pct = exam.total_points > 0 ? Math.round((totalEarned / exam.total_points) * 100) : 0;
      const now = nowIso();
      execute(
        `UPDATE exams SET status = 'graded', earned_points = ?, percentage = ?, weak_topics_json = ?, summary_feedback = ?, submitted_at = ? WHERE id = ?`,
        [
          Number(totalEarned.toFixed(2)),
          pct,
          JSON.stringify(result.weakTopics),
          result.summaryFeedback,
          now,
          exam.id,
        ]
      );
    });

    touchUserStreak(req.user!.id, todayDateString());
    execute(
      `INSERT INTO study_sessions (id, user_id, module, subject, duration_seconds, study_date, created_at)
       VALUES (?, ?, 'exams', ?, 420, ?, ?)`,
      [crypto.randomUUID(), req.user!.id, exam.subject, todayDateString(), nowIso()]
    );

    res.json({ ok: true });
  } catch (err) {
    const mapped = extractGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

router.delete('/:id', (req: AuthRequest, res) => {
  const exam = queryGet<{ id: string }>(`SELECT id FROM exams WHERE id = ? AND owner_id = ?`, [
    req.params.id,
    req.user!.id,
  ]);
  if (!exam) {
    res.status(404).json({ error: 'Exam not found.' });
    return;
  }
  execute(`DELETE FROM exams WHERE id = ?`, [exam.id]);
  res.json({ ok: true });
});

export default router;
