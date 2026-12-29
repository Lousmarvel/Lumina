import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { execute, nowIso, queryAll, queryGet, runTransaction, todayDateString } from '../db.ts';
import { requireAuth, touchUserStreak, type AuthRequest } from '../auth.ts';
import { buildDocumentOverviewExcerpt } from '../pdf.ts';
import { extractGeminiError, generateFlashcardsFromText } from '../gemini.ts';

const router = Router();
router.use(requireAuth);

const deckSchema = z.object({
  title: z.string().trim().min(2).max(120),
  subject: z.string().trim().max(80).optional().default('General'),
  description: z.string().trim().max(400).optional().default(''),
});

const cardSchema = z.object({
  front: z.string().trim().min(1).max(1000),
  back: z.string().trim().min(1).max(2000),
  hint: z.string().trim().max(500).optional().default(''),
  sourcePage: z.number().int().positive().optional().nullable(),
});

const generateSchema = z.object({
  documentId: z.string().trim().min(1),
  title: z.string().trim().max(120).optional(),
  count: z.number().int().min(3).max(25).optional().default(10),
  focus: z.string().trim().max(240).optional().default(''),
});

const reviewSchema = z.object({
  // 0 = Again, 1 = Hard, 2 = Good, 3 = Easy
  rating: z.number().int().min(0).max(3),
});

function summarizeDeck(deck: {
  id: string;
  owner_id: string;
  document_id: string | null;
  title: string;
  subject: string;
  description: string;
  is_shared: number;
  created_at: string;
  updated_at: string;
}) {
  const now = nowIso();
  const stats = queryGet<{ total: number; mastered: number; due: number }>(
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN mastered = 1 THEN 1 ELSE 0 END) AS mastered,
       SUM(CASE WHEN next_review_at <= ? THEN 1 ELSE 0 END) AS due
     FROM flashcards WHERE deck_id = ?`,
    [now, deck.id]
  );
  const doc = deck.document_id
    ? queryGet<{ title: string }>(`SELECT title FROM documents WHERE id = ?`, [deck.document_id])
    : null;
  return {
    id: deck.id,
    ownerId: deck.owner_id,
    documentId: deck.document_id,
    documentTitle: doc?.title || null,
    title: deck.title,
    subject: deck.subject,
    description: deck.description,
    isShared: Boolean(deck.is_shared),
    totalCards: Number(stats?.total || 0),
    masteredCards: Number(stats?.mastered || 0),
    dueCards: Number(stats?.due || 0),
    createdAt: deck.created_at,
    updatedAt: deck.updated_at,
  };
}

router.get('/decks', (req: AuthRequest, res) => {
  const decks = queryAll<{
    id: string;
    owner_id: string;
    document_id: string | null;
    title: string;
    subject: string;
    description: string;
    is_shared: number;
    created_at: string;
    updated_at: string;
  }>(`SELECT * FROM flashcard_decks WHERE owner_id = ? ORDER BY updated_at DESC`, [req.user!.id]);

  res.json({ decks: decks.map(summarizeDeck) });
});

router.post('/decks', (req: AuthRequest, res) => {
  const parsed = deckSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid deck data.' });
    return;
  }
  const id = crypto.randomUUID();
  const now = nowIso();
  execute(
    `INSERT INTO flashcard_decks (id, owner_id, document_id, title, subject, description, is_shared, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, ?, 0, ?, ?)`,
    [id, req.user!.id, parsed.data.title, parsed.data.subject, parsed.data.description, now, now]
  );
  const deck = queryGet<Parameters<typeof summarizeDeck>[0]>(`SELECT * FROM flashcard_decks WHERE id = ?`, [id])!;
  res.status(201).json({ deck: summarizeDeck(deck) });
});

router.post('/generate', async (req: AuthRequest, res) => {
  const parsed = generateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a document and valid card count.' });
    return;
  }

  const doc = queryGet<{ id: string; title: string; subject: string }>(
    `SELECT id, title, subject FROM documents WHERE id = ? AND owner_id = ?`,
    [parsed.data.documentId, req.user!.id]
  );
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const pages = queryAll<{ page_number: number; content: string }>(
    `SELECT page_number, content FROM document_pages WHERE document_id = ? ORDER BY page_number ASC`,
    [doc.id]
  );
  if (pages.length === 0) {
    res.status(400).json({ error: 'This document has no extracted text to generate flashcards from.' });
    return;
  }

  try {
    const excerpt = buildDocumentOverviewExcerpt(
      pages.map((p) => ({ pageNumber: p.page_number, text: p.content })),
      30000
    );
    const cards = await generateFlashcardsFromText({
      title: doc.title,
      excerpt,
      count: parsed.data.count,
      focus: parsed.data.focus,
    });
    if (cards.length === 0) {
      res.status(502).json({ error: 'No flashcards could be generated from this document.' });
      return;
    }

    const deckId = crypto.randomUUID();
    const now = nowIso();
    const deckTitle = parsed.data.title?.trim() || `${doc.title.slice(0, 70)} Deck`;
    runTransaction(() => {
      execute(
        `INSERT INTO flashcard_decks (id, owner_id, document_id, title, subject, description, is_shared, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [deckId, req.user!.id, doc.id, deckTitle, doc.subject, `Generated from "${doc.title}"`, now, now]
      );
      for (const c of cards) {
        execute(
          `INSERT INTO flashcards (id, deck_id, front, back, hint, source_page, ease_factor, interval_days, repetitions, next_review_at, last_rating, mastered, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 2.5, 0, 0, ?, NULL, 0, ?, ?)`,
          [crypto.randomUUID(), deckId, c.front, c.back, c.hint, c.sourcePage, now, now, now]
        );
      }
    });

    const deck = queryGet<Parameters<typeof summarizeDeck>[0]>(`SELECT * FROM flashcard_decks WHERE id = ?`, [deckId])!;
    res.status(201).json({ deck: summarizeDeck(deck), generatedCount: cards.length });
  } catch (err) {
    const mapped = extractGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

router.get('/decks/:id', (req: AuthRequest, res) => {
  const deck = queryGet<Parameters<typeof summarizeDeck>[0]>(
    `SELECT * FROM flashcard_decks WHERE id = ? AND (owner_id = ? OR is_shared = 1)`,
    [req.params.id, req.user!.id]
  );
  if (!deck) {
    res.status(404).json({ error: 'Flashcard deck not found.' });
    return;
  }
  const cards = queryAll<{
    id: string;
    deck_id: string;
    front: string;
    back: string;
    hint: string;
    source_page: number | null;
    ease_factor: number;
    interval_days: number;
    repetitions: number;
    next_review_at: string;
    last_rating: number | null;
    mastered: number;
    created_at: string;
    updated_at: string;
  }>(`SELECT * FROM flashcards WHERE deck_id = ? ORDER BY created_at ASC`, [deck.id]).map((c) => ({
    id: c.id,
    deckId: c.deck_id,
    front: c.front,
    back: c.back,
    hint: c.hint,
    sourcePage: c.source_page,
    easeFactor: c.ease_factor,
    intervalDays: c.interval_days,
    repetitions: c.repetitions,
    nextReviewAt: c.next_review_at,
    lastRating: c.last_rating,
    mastered: Boolean(c.mastered),
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  }));

  res.json({
    deck: summarizeDeck(deck),
    canEdit: deck.owner_id === req.user!.id,
    cards,
  });
});

// Clone a shared deck into current user's library
router.post('/decks/:id/clone', (req: AuthRequest, res) => {
  const sourceDeck = queryGet<Parameters<typeof summarizeDeck>[0]>(
    `SELECT * FROM flashcard_decks WHERE id = ? AND (owner_id = ? OR is_shared = 1)`,
    [req.params.id, req.user!.id]
  );
  if (!sourceDeck) {
    res.status(404).json({ error: 'Shared deck not found.' });
    return;
  }
  const sourceCards = queryAll<{ front: string; back: string; hint: string; source_page: number | null }>(
    `SELECT front, back, hint, source_page FROM flashcards WHERE deck_id = ?`,
    [sourceDeck.id]
  );
  const newDeckId = crypto.randomUUID();
  const now = nowIso();
  runTransaction(() => {
    execute(
      `INSERT INTO flashcard_decks (id, owner_id, document_id, title, subject, description, is_shared, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?, ?, 0, ?, ?)`,
      [newDeckId, req.user!.id, `${sourceDeck.title} (Copy)`, sourceDeck.subject, sourceDeck.description, now, now]
    );
    for (const c of sourceCards) {
      execute(
        `INSERT INTO flashcards (id, deck_id, front, back, hint, source_page, ease_factor, interval_days, repetitions, next_review_at, last_rating, mastered, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 2.5, 0, 0, ?, NULL, 0, ?, ?)`,
        [crypto.randomUUID(), newDeckId, c.front, c.back, c.hint, c.source_page, now, now, now]
      );
    }
  });
  const created = queryGet<Parameters<typeof summarizeDeck>[0]>(`SELECT * FROM flashcard_decks WHERE id = ?`, [newDeckId])!;
  res.status(201).json({ deck: summarizeDeck(created) });
});

router.patch('/decks/:id', (req: AuthRequest, res) => {
  const deck = queryGet<{ id: string }>(`SELECT id FROM flashcard_decks WHERE id = ? AND owner_id = ?`, [
    req.params.id,
    req.user!.id,
  ]);
  if (!deck) {
    res.status(404).json({ error: 'Deck not found.' });
    return;
  }
  const isShared = req.body?.isShared;
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : null;
  const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim().slice(0, 80) : null;
  if (typeof isShared === 'boolean') {
    execute(`UPDATE flashcard_decks SET is_shared = ?, updated_at = ? WHERE id = ?`, [
      isShared ? 1 : 0,
      nowIso(),
      deck.id,
    ]);
  }
  if (title) {
    execute(`UPDATE flashcard_decks SET title = ?, updated_at = ? WHERE id = ?`, [title, nowIso(), deck.id]);
  }
  if (subject) {
    execute(`UPDATE flashcard_decks SET subject = ?, updated_at = ? WHERE id = ?`, [subject, nowIso(), deck.id]);
  }
  const updated = queryGet<Parameters<typeof summarizeDeck>[0]>(`SELECT * FROM flashcard_decks WHERE id = ?`, [deck.id])!;
  res.json({ deck: summarizeDeck(updated) });
});

router.delete('/decks/:id', (req: AuthRequest, res) => {
  const deck = queryGet<{ id: string }>(`SELECT id FROM flashcard_decks WHERE id = ? AND owner_id = ?`, [
    req.params.id,
    req.user!.id,
  ]);
  if (!deck) {
    res.status(404).json({ error: 'Deck not found.' });
    return;
  }
  execute(`DELETE FROM flashcard_decks WHERE id = ?`, [deck.id]);
  res.json({ ok: true });
});

router.post('/decks/:id/cards', (req: AuthRequest, res) => {
  const deck = queryGet<{ id: string }>(`SELECT id FROM flashcard_decks WHERE id = ? AND owner_id = ?`, [
    req.params.id,
    req.user!.id,
  ]);
  if (!deck) {
    res.status(404).json({ error: 'Deck not found.' });
    return;
  }
  const parsed = cardSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid card content.' });
    return;
  }
  const id = crypto.randomUUID();
  const now = nowIso();
  execute(
    `INSERT INTO flashcards (id, deck_id, front, back, hint, source_page, ease_factor, interval_days, repetitions, next_review_at, last_rating, mastered, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 2.5, 0, 0, ?, NULL, 0, ?, ?)`,
    [id, deck.id, parsed.data.front, parsed.data.back, parsed.data.hint, parsed.data.sourcePage ?? null, now, now, now]
  );
  execute(`UPDATE flashcard_decks SET updated_at = ? WHERE id = ?`, [now, deck.id]);
  res.status(201).json({
    card: {
      id,
      deckId: deck.id,
      front: parsed.data.front,
      back: parsed.data.back,
      hint: parsed.data.hint,
      sourcePage: parsed.data.sourcePage ?? null,
      easeFactor: 2.5,
      intervalDays: 0,
      repetitions: 0,
      nextReviewAt: now,
      lastRating: null,
      mastered: false,
      createdAt: now,
      updatedAt: now,
    },
  });
});

router.patch('/cards/:cardId', (req: AuthRequest, res) => {
  const card = queryGet<{ id: string; deck_id: string }>(
    `SELECT c.id, c.deck_id FROM flashcards c
     INNER JOIN flashcard_decks d ON d.id = c.deck_id
     WHERE c.id = ? AND d.owner_id = ?`,
    [req.params.cardId, req.user!.id]
  );
  if (!card) {
    res.status(404).json({ error: 'Card not found.' });
    return;
  }
  const parsed = cardSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid card update.' });
    return;
  }
  const now = nowIso();
  execute(
    `UPDATE flashcards SET front = ?, back = ?, hint = ?, source_page = ?, updated_at = ? WHERE id = ?`,
    [parsed.data.front, parsed.data.back, parsed.data.hint, parsed.data.sourcePage ?? null, now, card.id]
  );
  res.json({ ok: true });
});

router.delete('/cards/:cardId', (req: AuthRequest, res) => {
  const card = queryGet<{ id: string }>(
    `SELECT c.id FROM flashcards c
     INNER JOIN flashcard_decks d ON d.id = c.deck_id
     WHERE c.id = ? AND d.owner_id = ?`,
    [req.params.cardId, req.user!.id]
  );
  if (!card) {
    res.status(404).json({ error: 'Card not found.' });
    return;
  }
  execute(`DELETE FROM flashcards WHERE id = ?`, [card.id]);
  res.json({ ok: true });
});

// SM-2 spaced repetition review update
router.post('/cards/:cardId/review', (req: AuthRequest, res) => {
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid rating.' });
    return;
  }
  const card = queryGet<{
    id: string;
    deck_id: string;
    subject: string;
    ease_factor: number;
    interval_days: number;
    repetitions: number;
  }>(
    `SELECT c.id, c.deck_id, d.subject, c.ease_factor, c.interval_days, c.repetitions
     FROM flashcards c
     INNER JOIN flashcard_decks d ON d.id = c.deck_id
     WHERE c.id = ? AND d.owner_id = ?`,
    [req.params.cardId, req.user!.id]
  );
  if (!card) {
    res.status(404).json({ error: 'Card not found.' });
    return;
  }

  // Map 0..3 -> SM-2 quality 1..5
  const rating = parsed.data.rating;
  const qMap = [1, 3, 4, 5];
  const q = qMap[rating];

  let ease = card.ease_factor || 2.5;
  let reps = card.repetitions || 0;
  let interval = card.interval_days || 0;

  if (rating === 0) {
    reps = 0;
    interval = 1; // retry tomorrow (also marked due immediately in UI session if needed)
  } else if (rating === 1) {
    reps = Math.max(1, reps);
    interval = Math.max(1, Math.round(Math.max(1, interval) * 1.2));
  } else {
    if (reps === 0) {
      interval = rating === 3 ? 4 : 1;
    } else if (reps === 1) {
      interval = rating === 3 ? 9 : 6;
    } else {
      interval = Math.round(interval * ease * (rating === 3 ? 1.3 : 1));
    }
    reps += 1;
  }

  ease = Math.max(1.3, Number((ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2)));
  const mastered = reps >= 2 && interval >= 6 && rating >= 2 ? 1 : 0;
  const nextReview = new Date(Date.now() + interval * 24 * 60 * 60 * 1000).toISOString();
  const now = nowIso();

  execute(
    `UPDATE flashcards SET ease_factor = ?, interval_days = ?, repetitions = ?, next_review_at = ?, last_rating = ?, mastered = ?, updated_at = ?
     WHERE id = ?`,
    [ease, interval, reps, nextReview, rating, mastered, now, card.id]
  );
  execute(`UPDATE flashcard_decks SET updated_at = ? WHERE id = ?`, [now, card.deck_id]);
  touchUserStreak(req.user!.id, todayDateString());

  res.json({
    card: {
      id: card.id,
      easeFactor: ease,
      intervalDays: interval,
      repetitions: reps,
      nextReviewAt: nextReview,
      lastRating: rating,
      mastered: Boolean(mastered),
    },
  });
});

export default router;
