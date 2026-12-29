import crypto from 'crypto';
import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { execute, nowIso, queryAll, queryGet, todayDateString } from '../db.ts';
import { requireAuth, touchUserStreak, type AuthRequest } from '../auth.ts';
import {
  AUDIO_MIMES,
  audioUpload,
  getStoredFile,
  IMAGE_MIMES,
  inferSafeMime,
  mediaUpload,
  saveUploadedBuffer,
} from '../storage.ts';
import { selectRelevantPages } from '../pdf.ts';
import { ai, extractGeminiError, synthesizeSpeechWav, transcribeAudioBuffer } from '../gemini.ts';

const router = Router();
router.use(requireAuth);

router.get('/conversations', (req: AuthRequest, res) => {
  const rows = queryAll<{
    id: string;
    document_id: string | null;
    title: string;
    knowledge_level: string;
    created_at: string;
    updated_at: string;
    document_title: string | null;
  }>(
    `SELECT c.*, d.title AS document_title
     FROM tutor_conversations c
     LEFT JOIN documents d ON d.id = c.document_id
     WHERE c.user_id = ?
     ORDER BY c.updated_at DESC`,
    [req.user!.id]
  );

  res.json({
    conversations: rows.map((r) => ({
      id: r.id,
      documentId: r.document_id,
      documentTitle: r.document_title,
      title: r.title,
      knowledgeLevel: r.knowledge_level,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

const createConvSchema = z.object({
  title: z.string().trim().max(120).optional(),
  documentId: z.string().trim().optional().nullable(),
  knowledgeLevel: z.enum(['foundational', 'undergraduate', 'graduate']).optional(),
});

router.post('/conversations', (req: AuthRequest, res) => {
  const parsed = createConvSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation parameters.' });
    return;
  }

  let docTitle: string | null = null;
  let validDocId: string | null = null;
  if (parsed.data.documentId) {
    const doc = queryGet<{ id: string; title: string }>(
      `SELECT id, title FROM documents WHERE id = ? AND owner_id = ?`,
      [parsed.data.documentId, req.user!.id]
    );
    if (!doc) {
      res.status(404).json({ error: 'Selected document was not found.' });
      return;
    }
    validDocId = doc.id;
    docTitle = doc.title;
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  const title = parsed.data.title || (docTitle ? `Study: ${docTitle.slice(0, 60)}` : 'New Tutor Session');
  const level = parsed.data.knowledgeLevel || req.user!.knowledge_level || 'undergraduate';

  execute(
    `INSERT INTO tutor_conversations (id, user_id, document_id, title, knowledge_level, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, req.user!.id, validDocId, title, level, now, now]
  );

  res.status(201).json({
    conversation: {
      id,
      documentId: validDocId,
      documentTitle: docTitle,
      title,
      knowledgeLevel: level,
      createdAt: now,
      updatedAt: now,
    },
  });
});

router.get('/conversations/:id', (req: AuthRequest, res) => {
  const conv = queryGet<{
    id: string;
    document_id: string | null;
    title: string;
    knowledge_level: string;
    created_at: string;
    updated_at: string;
  }>(`SELECT * FROM tutor_conversations WHERE id = ? AND user_id = ?`, [req.params.id, req.user!.id]);

  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const messages = queryAll<{
    id: string;
    role: string;
    content: string;
    attachment_file_id: string | null;
    attachment_name: string;
    attachment_mime: string;
    cited_pages_json: string;
    is_voice: number;
    created_at: string;
  }>(`SELECT * FROM tutor_messages WHERE conversation_id = ? ORDER BY created_at ASC`, [conv.id]).map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    attachmentUrl: m.attachment_file_id ? `/api/files/${m.attachment_file_id}` : null,
    attachmentName: m.attachment_name,
    attachmentMime: m.attachment_mime,
    citedPages: JSON.parse(m.cited_pages_json || '[]') as number[],
    isVoice: Boolean(m.is_voice),
    createdAt: m.created_at,
  }));

  const doc = conv.document_id
    ? queryGet<{ id: string; title: string; subject: string }>(`SELECT id, title, subject FROM documents WHERE id = ?`, [
        conv.document_id,
      ])
    : null;

  res.json({
    conversation: {
      id: conv.id,
      documentId: conv.document_id,
      documentTitle: doc?.title || null,
      documentSubject: doc?.subject || null,
      title: conv.title,
      knowledgeLevel: conv.knowledge_level,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
    },
    messages,
  });
});

router.patch('/conversations/:id', (req: AuthRequest, res) => {
  const conv = queryGet<{ id: string }>(`SELECT id FROM tutor_conversations WHERE id = ? AND user_id = ?`, [
    req.params.id,
    req.user!.id,
  ]);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const level = req.body?.knowledgeLevel;
  const documentId = req.body?.documentId;
  if (level && ['foundational', 'undergraduate', 'graduate'].includes(level)) {
    execute(`UPDATE tutor_conversations SET knowledge_level = ?, updated_at = ? WHERE id = ?`, [
      level,
      nowIso(),
      conv.id,
    ]);
  }
  if (documentId === null) {
    execute(`UPDATE tutor_conversations SET document_id = NULL, updated_at = ? WHERE id = ?`, [nowIso(), conv.id]);
  } else if (typeof documentId === 'string' && documentId) {
    const doc = queryGet<{ id: string }>(`SELECT id FROM documents WHERE id = ? AND owner_id = ?`, [
      documentId,
      req.user!.id,
    ]);
    if (doc) {
      execute(`UPDATE tutor_conversations SET document_id = ?, updated_at = ? WHERE id = ?`, [
        doc.id,
        nowIso(),
        conv.id,
      ]);
    }
  }
  res.json({ ok: true });
});

router.delete('/conversations/:id', (req: AuthRequest, res) => {
  const conv = queryGet<{ id: string }>(`SELECT id FROM tutor_conversations WHERE id = ? AND user_id = ?`, [
    req.params.id,
    req.user!.id,
  ]);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  execute(`DELETE FROM tutor_conversations WHERE id = ?`, [conv.id]);
  res.json({ ok: true });
});

// Send message (multipart optional image attachment) and stream SSE response from Gemini Helium
router.post('/conversations/:id/messages', mediaUpload.single('attachment'), async (req: AuthRequest, res) => {
  const conv = queryGet<{
    id: string;
    document_id: string | null;
    title: string;
    knowledge_level: string;
  }>(`SELECT * FROM tutor_conversations WHERE id = ? AND user_id = ?`, [req.params.id, req.user!.id]);

  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const promptText = String(req.body?.content || '').trim();
  const isVoice = req.body?.isVoice === 'true' || req.body?.isVoice === true;
  if (!promptText && !req.file) {
    res.status(400).json({ error: 'Please enter a message or attach an image.' });
    return;
  }

  let attachmentFileId: string | null = null;
  let attachmentName = '';
  let attachmentMime = '';
  let imageBase64: string | null = null;

  if (req.file) {
    const mime = inferSafeMime(req.file);
    if (!IMAGE_MIMES.has(mime) && mime !== 'text/plain' && mime !== 'text/markdown') {
      res.status(400).json({ error: 'Tutor attachments support PNG, JPEG, WebP, GIF images or plain text notes.' });
      return;
    }
    const saved = saveUploadedBuffer({
      ownerId: req.user!.id,
      originalName: req.file.originalname,
      mimeType: mime,
      buffer: req.file.buffer,
      scope: 'private',
    });
    attachmentFileId = saved.id;
    attachmentName = saved.originalName;
    attachmentMime = saved.mimeType;
    if (IMAGE_MIMES.has(mime)) {
      imageBase64 = req.file.buffer.toString('base64');
    }
  }

  const userMsgId = crypto.randomUUID();
  const userContent = promptText || `Attached: ${attachmentName}`;
  const now = nowIso();

  execute(
    `INSERT INTO tutor_messages (id, conversation_id, role, content, attachment_file_id, attachment_name, attachment_mime, cited_pages_json, is_voice, created_at)
     VALUES (?, ?, 'user', ?, ?, ?, ?, '[]', ?, ?)`,
    [userMsgId, conv.id, userContent, attachmentFileId, attachmentName, attachmentMime, isVoice ? 1 : 0, now]
  );

  // Auto-title conversation on first message
  const msgCount = queryGet<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM tutor_messages WHERE conversation_id = ?`,
    [conv.id]
  )?.cnt || 0;
  if (msgCount <= 1 && !conv.document_id && promptText) {
    execute(`UPDATE tutor_conversations SET title = ?, updated_at = ? WHERE id = ?`, [
      promptText.slice(0, 64),
      now,
      conv.id,
    ]);
  } else {
    execute(`UPDATE tutor_conversations SET updated_at = ? WHERE id = ?`, [now, conv.id]);
  }

  // Load recent conversation history for multi-turn context
  const historyRows = queryAll<{
    id: string;
    role: string;
    content: string;
    attachment_file_id: string | null;
    attachment_mime: string;
  }>(
    `SELECT id, role, content, attachment_file_id, attachment_mime
     FROM tutor_messages WHERE conversation_id = ? ORDER BY created_at ASC`,
    [conv.id]
  ).slice(-14);

  let docContext = '';
  let candidatePages: number[] = [];
  if (conv.document_id) {
    const doc = queryGet<{ id: string; title: string; subject: string }>(
      `SELECT id, title, subject FROM documents WHERE id = ? AND owner_id = ?`,
      [conv.document_id, req.user!.id]
    );
    if (doc) {
      const pages = queryAll<{ page_number: number; content: string }>(
        `SELECT page_number, content FROM document_pages WHERE document_id = ? ORDER BY page_number ASC`,
        [doc.id]
      );
      const selected = selectRelevantPages(pages, userContent, 24000);
      candidatePages = selected.candidatePages;
      if (selected.excerpt) {
        docContext = `\n\nAttached Reference Document: "${doc.title}" (${doc.subject})\nWhen answering from this document, ALWAYS cite original page numbers clearly like (p. 4).\n\n${selected.excerpt}`;
      }
    }
  }

  const levelGuidance =
    conv.knowledge_level === 'foundational'
      ? 'Adapt explanations to a foundational level: use intuitive analogies, define every technical term, and break math/science into gentle small steps.'
      : conv.knowledge_level === 'graduate'
      ? 'Adapt explanations to a graduate/research level: prioritize rigor, formal notation, nuance, assumptions, edge cases, and derivation steps.'
      : 'Adapt explanations to a university undergraduate level: balance rigorous mathematical/scientific reasoning with clear step-by-step walkthroughs and concrete examples.';

  const systemInstruction = `You are Lumina, an expert personal university tutor. ${levelGuidance}
Provide accurate, structured Markdown explanations. Show step-by-step reasoning for academic, scientific, and mathematical problems. Never restart prior explanations unnecessarily—build seamlessly on the conversation context. Use clear headings, equations, and code blocks when helpful.${docContext}`;

  // Build stateless multi-turn input steps
  const priorHistory = historyRows.slice(0, -1);
  const inputSteps: Array<
    | { type: 'user_input'; content: Array<{ type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }> }
    | { type: 'model_output'; content: Array<{ type: 'text'; text: string }> }
  > = [];

  for (const h of priorHistory) {
    if (h.role === 'user') {
      inputSteps.push({
        type: 'user_input',
        content: [{ type: 'text', text: h.content }],
      });
    } else {
      inputSteps.push({
        type: 'model_output',
        content: [{ type: 'text', text: h.content }],
      });
    }
  }

  const currentContent: Array<{ type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }> = [];
  if (imageBase64 && attachmentMime) {
    currentContent.push({ type: 'image', mime_type: attachmentMime, data: imageBase64 });
  } else if (attachmentFileId && (attachmentMime === 'text/plain' || attachmentMime === 'text/markdown')) {
    const stored = getStoredFile(attachmentFileId);
    if (stored) {
      const noteText = fs.readFileSync(stored.absPath, 'utf8').slice(0, 12000);
      currentContent.push({ type: 'text', text: `Attached note (${attachmentName}):\n${noteText}` });
    }
  }
  currentContent.push({ type: 'text', text: userContent });
  inputSteps.push({ type: 'user_input', content: currentContent });

  // Stream SSE back to client
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  sendEvent({
    type: 'user_saved',
    message: {
      id: userMsgId,
      role: 'user',
      content: userContent,
      attachmentUrl: attachmentFileId ? `/api/files/${attachmentFileId}` : null,
      attachmentName,
      attachmentMime,
      citedPages: [],
      isVoice,
      createdAt: now,
    },
  });

  let fullReply = '';
  try {
    const stream = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input: inputSteps,
      stream: true,
      store: false,
    });

    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        fullReply += event.delta.text;
        sendEvent({ type: 'delta', text: event.delta.text });
      }
    }

    const citedPages = Array.from(
      new Set(
        Array.from(fullReply.matchAll(/\b(?:p\.?|page)\s*(\d{1,4})\b/gi))
          .map((m) => Number(m[1]))
          .filter((n) => Number.isFinite(n) && n >= 1)
      )
    ).sort((a, b) => a - b);

    const finalCitations = citedPages.length > 0 ? citedPages : conv.document_id ? candidatePages.slice(0, 3) : [];
    const assistantMsgId = crypto.randomUUID();
    const replyTime = nowIso();

    execute(
      `INSERT INTO tutor_messages (id, conversation_id, role, content, attachment_file_id, attachment_name, attachment_mime, cited_pages_json, is_voice, created_at)
       VALUES (?, ?, 'assistant', ?, NULL, '', '', ?, ?, ?)`,
      [assistantMsgId, conv.id, fullReply, JSON.stringify(finalCitations), isVoice ? 1 : 0, replyTime]
    );
    execute(`UPDATE tutor_conversations SET updated_at = ? WHERE id = ?`, [replyTime, conv.id]);

    touchUserStreak(req.user!.id, todayDateString());
    sendEvent({
      type: 'done',
      message: {
        id: assistantMsgId,
        role: 'assistant',
        content: fullReply,
        attachmentUrl: null,
        attachmentName: '',
        attachmentMime: '',
        citedPages: finalCitations,
        isVoice,
        createdAt: replyTime,
      },
    });
    res.end();
  } catch (err) {
    console.error('Tutor streaming error:', err);
    const mapped = extractGeminiError(err);
    sendEvent({ type: 'error', error: mapped.message });
    res.end();
  }
});

// Save a live voice conversation transcript turn into a conversation
const transcriptSchema = z.object({
  turns: z.array(
    z.object({
      role: z.enum(['user', 'assistant']),
      text: z.string().trim().min(1).max(8000),
    })
  ).min(1).max(200),
});

router.post('/conversations/:id/transcript', (req: AuthRequest, res) => {
  const conv = queryGet<{ id: string }>(`SELECT id FROM tutor_conversations WHERE id = ? AND user_id = ?`, [
    req.params.id,
    req.user!.id,
  ]);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const parsed = transcriptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid transcript payload.' });
    return;
  }
  const now = nowIso();
  for (const turn of parsed.data.turns) {
    execute(
      `INSERT INTO tutor_messages (id, conversation_id, role, content, attachment_file_id, attachment_name, attachment_mime, cited_pages_json, is_voice, created_at)
       VALUES (?, ?, ?, ?, NULL, '', '', '[]', 1, ?)`,
      [crypto.randomUUID(), conv.id, turn.role, turn.text, now]
    );
  }
  execute(`UPDATE tutor_conversations SET updated_at = ? WHERE id = ?`, [now, conv.id]);
  touchUserStreak(req.user!.id, todayDateString());
  res.json({ ok: true, savedCount: parsed.data.turns.length });
});

// Voice transcription endpoint (gemini-3.5-transcribe)
router.post('/voice/transcribe', audioUpload.single('audio'), async (req: AuthRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No audio recording provided.' });
    return;
  }
  const mime = inferSafeMime(req.file);
  const safeMime = AUDIO_MIMES.has(mime) ? mime : 'audio/webm';
  try {
    const text = await transcribeAudioBuffer(req.file.buffer.toString('base64'), safeMime);
    res.json({ text });
  } catch (err) {
    console.error('Transcription error:', err);
    const mapped = extractGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

// Text-to-speech endpoint (gemini-3.8-flash-lite-tts)
const ttsSchema = z.object({
  text: z.string().trim().min(1).max(3500),
  voice: z.string().trim().optional().default('Kore'),
});

router.post('/voice/tts', async (req: AuthRequest, res) => {
  const parsed = ttsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide text to synthesize.' });
    return;
  }
  try {
    const { base64Wav, mimeType } = await synthesizeSpeechWav(parsed.data.text, parsed.data.voice);
    res.json({ audioBase64: base64Wav, mimeType });
  } catch (err) {
    console.error('TTS error:', err);
    const mapped = extractGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

export default router;
