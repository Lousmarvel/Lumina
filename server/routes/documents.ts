import crypto from 'crypto';
import path from 'path';
import { Router } from 'express';
import { z } from 'zod';
import { execute, nowIso, queryAll, queryGet, runTransaction, todayDateString } from '../db.ts';
import { requireAuth, touchUserStreak, type AuthRequest } from '../auth.ts';
import { deleteStoredFile, docUpload, DOCUMENT_MIMES, inferSafeMime, saveUploadedBuffer } from '../storage.ts';
import { buildDocumentOverviewExcerpt, extractDocumentPages, selectRelevantPages } from '../pdf.ts';
import { ai, analyzeDocumentContent, extractGeminiError } from '../gemini.ts';

const router = Router();

router.use(requireAuth);

router.get('/', (req: AuthRequest, res) => {
  const docs = queryAll<{
    id: string;
    title: string;
    subject: string;
    page_count: number;
    word_count: number;
    status: string;
    summary: string;
    file_id: string | null;
    error_message: string;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT id, title, subject, page_count, word_count, status, summary, file_id, error_message, created_at, updated_at
     FROM documents WHERE owner_id = ? ORDER BY created_at DESC`,
    [req.user!.id]
  );

  const enriched = docs.map((d) => {
    const chCount = queryGet<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM document_chapters WHERE document_id = ?`, [d.id])?.cnt || 0;
    const conceptCount = queryGet<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM document_concepts WHERE document_id = ?`, [d.id])?.cnt || 0;
    return {
      id: d.id,
      title: d.title,
      subject: d.subject,
      pageCount: d.page_count,
      wordCount: d.word_count,
      status: d.status,
      summaryPreview: d.summary.slice(0, 220),
      fileUrl: d.file_id ? `/api/files/${d.file_id}` : null,
      chapterCount: chCount,
      conceptCount,
      errorMessage: d.error_message,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
    };
  });

  res.json({ documents: enriched });
});

router.post('/upload', docUpload.single('file'), async (req: AuthRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select a PDF, TXT, Markdown, or CSV file to upload.' });
    return;
  }

  const mime = inferSafeMime(req.file);
  const ext = path.extname(req.file.originalname || '').toLowerCase();
  const allowedExt = new Set(['.pdf', '.txt', '.md', '.markdown', '.csv']);
  if (!DOCUMENT_MIMES.has(mime) || (!allowedExt.has(ext) && mime !== 'application/pdf' && mime !== 'text/plain')) {
    res.status(400).json({ error: 'Unsupported file type. Please upload a PDF, TXT, Markdown, or CSV document.' });
    return;
  }

  const rawTitle = String(req.body?.title || '').trim();
  const fallbackTitle = path.basename(req.file.originalname, ext).replace(/[_-]+/g, ' ').trim();
  const title = (rawTitle || fallbackTitle || 'Untitled Document').slice(0, 160);
  const subjectHint = String(req.body?.subject || '').trim().slice(0, 80);

  let savedFileId: string | null = null;
  try {
    const saved = saveUploadedBuffer({
      ownerId: req.user!.id,
      originalName: req.file.originalname,
      mimeType: mime,
      buffer: req.file.buffer,
      scope: 'private',
    });
    savedFileId = saved.id;

    const extracted = await extractDocumentPages(req.file.buffer, mime);
    const hasReadableText = extracted.wordCount >= 10;

    const docId = crypto.randomUUID();
    const now = nowIso();

    runTransaction(() => {
      execute(
        `INSERT INTO documents (id, owner_id, file_id, title, subject, page_count, word_count, status, summary, simplified_explanation, error_message, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', '', '', ?, ?)`,
        [
          docId,
          req.user!.id,
          saved.id,
          title,
          subjectHint || 'General',
          extracted.pages.length,
          extracted.wordCount,
          hasReadableText ? 'analyzing' : 'ready',
          now,
          now,
        ]
      );

      for (const p of extracted.pages) {
        execute(
          `INSERT INTO document_pages (id, document_id, page_number, content) VALUES (?, ?, ?, ?)`,
          [crypto.randomUUID(), docId, p.pageNumber, p.text]
        );
      }
    });

    if (!hasReadableText) {
      execute(
        `UPDATE documents SET status = 'error', error_message = ?, updated_at = ? WHERE id = ?`,
        ['This document appears to contain scanned images or very little selectable text. Please upload a text-searchable PDF or Markdown/text notes.', nowIso(), docId]
      );
      res.status(201).json({
        documentId: docId,
        status: 'error',
        warning: 'Document saved, but very little selectable text was found to analyze.',
      });
      return;
    }

    const overviewExcerpt = buildDocumentOverviewExcerpt(extracted.pages);
    try {
      const analysis = await analyzeDocumentContent({
        title,
        pageCount: extracted.pages.length,
        excerpt: overviewExcerpt,
      });

      runTransaction(() => {
        execute(
          `UPDATE documents SET subject = ?, summary = ?, simplified_explanation = ?, status = 'ready', error_message = '', updated_at = ? WHERE id = ?`,
          [
            subjectHint || analysis.subject || 'General',
            analysis.summary,
            analysis.simplifiedExplanation,
            nowIso(),
            docId,
          ]
        );

        analysis.chapters.forEach((ch, idx) => {
          execute(
            `INSERT INTO document_chapters (id, document_id, order_index, title, page_start, page_end, summary, key_topics_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              crypto.randomUUID(),
              docId,
              idx + 1,
              ch.title,
              ch.pageStart,
              ch.pageEnd,
              ch.summary,
              JSON.stringify(ch.keyTopics),
            ]
          );
        });

        analysis.concepts.forEach((c) => {
          execute(
            `INSERT INTO document_concepts (id, document_id, kind, term, explanation, formula, page_number)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [crypto.randomUUID(), docId, c.kind, c.term, c.explanation, c.formula, c.pageNumber]
          );
        });
      });

      touchUserStreak(req.user!.id, todayDateString());
      execute(
        `INSERT INTO study_sessions (id, user_id, module, subject, duration_seconds, study_date, created_at)
         VALUES (?, ?, 'documents', ?, 180, ?, ?)`,
        [crypto.randomUUID(), req.user!.id, subjectHint || analysis.subject || 'General', todayDateString(), nowIso()]
      );

      res.status(201).json({ documentId: docId, status: 'ready' });
    } catch (aiErr) {
      const mapped = extractGeminiError(aiErr);
      execute(
        `UPDATE documents SET status = 'error', error_message = ?, updated_at = ? WHERE id = ?`,
        [mapped.message, nowIso(), docId]
      );
      res.status(201).json({
        documentId: docId,
        status: 'error',
        error: mapped.message,
      });
    }
  } catch (err) {
    if (savedFileId) deleteStoredFile(savedFileId);
    console.error('Document upload error:', err);
    res.status(500).json({ error: 'Could not process the uploaded document. Please verify the file is valid and try again.' });
  }
});

router.get('/:id', (req: AuthRequest, res) => {
  const doc = queryGet<{
    id: string;
    owner_id: string;
    file_id: string | null;
    title: string;
    subject: string;
    page_count: number;
    word_count: number;
    status: string;
    summary: string;
    simplified_explanation: string;
    error_message: string;
    created_at: string;
    updated_at: string;
  }>(`SELECT * FROM documents WHERE id = ? AND owner_id = ?`, [req.params.id, req.user!.id]);

  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  const chapters = queryAll<{
    id: string;
    order_index: number;
    title: string;
    page_start: number;
    page_end: number;
    summary: string;
    key_topics_json: string;
  }>(`SELECT * FROM document_chapters WHERE document_id = ? ORDER BY order_index ASC`, [doc.id]).map((c) => ({
    id: c.id,
    orderIndex: c.order_index,
    title: c.title,
    pageStart: c.page_start,
    pageEnd: c.page_end,
    summary: c.summary,
    keyTopics: JSON.parse(c.key_topics_json || '[]') as string[],
  }));

  const concepts = queryAll<{
    id: string;
    kind: string;
    term: string;
    explanation: string;
    formula: string;
    page_number: number;
  }>(`SELECT * FROM document_concepts WHERE document_id = ? ORDER BY page_number ASC`, [doc.id]).map((c) => ({
    id: c.id,
    kind: c.kind,
    term: c.term,
    explanation: c.explanation,
    formula: c.formula,
    pageNumber: c.page_number,
  }));

  const pages = queryAll<{ page_number: number; content: string }>(
    `SELECT page_number, content FROM document_pages WHERE document_id = ? ORDER BY page_number ASC`,
    [doc.id]
  ).map((p) => ({ pageNumber: p.page_number, content: p.content }));

  res.json({
    document: {
      id: doc.id,
      title: doc.title,
      subject: doc.subject,
      pageCount: doc.page_count,
      wordCount: doc.word_count,
      status: doc.status,
      summary: doc.summary,
      simplifiedExplanation: doc.simplified_explanation,
      errorMessage: doc.error_message,
      fileUrl: doc.file_id ? `/api/files/${doc.file_id}` : null,
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
      chapters,
      concepts,
      pages,
    },
  });
});

router.post('/:id/reanalyze', async (req: AuthRequest, res) => {
  const doc = queryGet<{ id: string; title: string; subject: string; page_count: number }>(
    `SELECT id, title, subject, page_count FROM documents WHERE id = ? AND owner_id = ?`,
    [req.params.id, req.user!.id]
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
    res.status(400).json({ error: 'No extracted pages found for this document.' });
    return;
  }

  try {
    const excerpt = buildDocumentOverviewExcerpt(pages.map((p) => ({ pageNumber: p.page_number, text: p.content })));
    const analysis = await analyzeDocumentContent({ title: doc.title, pageCount: doc.page_count, excerpt });
    runTransaction(() => {
      execute(`DELETE FROM document_chapters WHERE document_id = ?`, [doc.id]);
      execute(`DELETE FROM document_concepts WHERE document_id = ?`, [doc.id]);
      execute(
        `UPDATE documents SET subject = ?, summary = ?, simplified_explanation = ?, status = 'ready', error_message = '', updated_at = ? WHERE id = ?`,
        [analysis.subject || doc.subject, analysis.summary, analysis.simplifiedExplanation, nowIso(), doc.id]
      );
      analysis.chapters.forEach((ch, idx) => {
        execute(
          `INSERT INTO document_chapters (id, document_id, order_index, title, page_start, page_end, summary, key_topics_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [crypto.randomUUID(), doc.id, idx + 1, ch.title, ch.pageStart, ch.pageEnd, ch.summary, JSON.stringify(ch.keyTopics)]
        );
      });
      analysis.concepts.forEach((c) => {
        execute(
          `INSERT INTO document_concepts (id, document_id, kind, term, explanation, formula, page_number)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [crypto.randomUUID(), doc.id, c.kind, c.term, c.explanation, c.formula, c.pageNumber]
        );
      });
    });
    res.json({ ok: true });
  } catch (err) {
    const mapped = extractGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

const askSchema = z.object({
  question: z.string().trim().min(2).max(2000),
});

router.post('/:id/ask', async (req: AuthRequest, res) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid question.' });
    return;
  }
  const doc = queryGet<{ id: string; title: string }>(
    `SELECT id, title FROM documents WHERE id = ? AND owner_id = ?`,
    [req.params.id, req.user!.id]
  );
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const pages = queryAll<{ page_number: number; content: string }>(
    `SELECT page_number, content FROM document_pages WHERE document_id = ? ORDER BY page_number ASC`,
    [doc.id]
  );
  const { excerpt, candidatePages } = selectRelevantPages(pages, parsed.data.question);
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'Answer strictly using the provided document excerpts. Cite exact page numbers like (p. 3) after factual claims. If the answer is not present in the excerpts, say so clearly.',
      input: `Document: ${doc.title}\n\nExcerpts:\n${excerpt}\n\nStudent Question: ${parsed.data.question}`,
      store: false,
    });
    const answer = interaction.output_text || '';
    const citedPages = Array.from(
      new Set(
        Array.from(answer.matchAll(/\b(?:p\.?|page)\s*(\d{1,4})\b/gi))
          .map((m) => Number(m[1]))
          .filter((n) => Number.isFinite(n) && n >= 1)
      )
    ).sort((a, b) => a - b);

    res.json({
      answer,
      citedPages: citedPages.length > 0 ? citedPages : candidatePages.slice(0, 4),
    });
  } catch (err) {
    const mapped = extractGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

router.delete('/:id', (req: AuthRequest, res) => {
  const doc = queryGet<{ id: string; file_id: string | null }>(
    `SELECT id, file_id FROM documents WHERE id = ? AND owner_id = ?`,
    [req.params.id, req.user!.id]
  );
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  execute(`DELETE FROM documents WHERE id = ?`, [doc.id]);
  if (doc.file_id) deleteStoredFile(doc.file_id);
  res.json({ ok: true });
});

export default router;
