import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { execute, nowIso, queryAll, queryGet } from '../db.ts';
import { requireAuth, type AuthRequest } from '../auth.ts';
import {
  DOCUMENT_MIMES,
  IMAGE_MIMES,
  inferSafeMime,
  mediaUpload,
  saveUploadedBuffer,
} from '../storage.ts';

const router = Router();
router.use(requireAuth);

function generateInviteCode(): string {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function hydratePost(
  p: {
    id: string;
    author_id: string;
    group_id: string | null;
    title: string;
    body: string;
    subject: string;
    code_snippet: string;
    code_language: string;
    attachment_file_id: string | null;
    attachment_name: string;
    attachment_mime: string;
    shared_deck_id: string | null;
    created_at: string;
    updated_at: string;
    author_name: string;
    author_major: string;
    author_university: string;
    author_avatar: string | null;
    group_name: string | null;
  },
  userId: string
) {
  const likesCount = queryGet<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM post_likes WHERE post_id = ?`, [p.id])?.cnt || 0;
  const liked = Boolean(queryGet(`SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?`, [p.id, userId]));
  const bookmarked = Boolean(queryGet(`SELECT 1 FROM post_bookmarks WHERE post_id = ? AND user_id = ?`, [p.id, userId]));
  const commentCount = queryGet<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM post_comments WHERE post_id = ?`, [p.id])?.cnt || 0;

  const sharedDeck = p.shared_deck_id
    ? queryGet<{ id: string; title: string; subject: string; card_count: number }>(
        `SELECT d.id, d.title, d.subject, (SELECT COUNT(*) FROM flashcards f WHERE f.deck_id = d.id) AS card_count
         FROM flashcard_decks d WHERE d.id = ?`,
        [p.shared_deck_id]
      )
    : null;

  return {
    id: p.id,
    authorId: p.author_id,
    authorName: p.author_name,
    authorMajor: p.author_major,
    authorUniversity: p.author_university,
    authorAvatarUrl: p.author_avatar ? `/api/files/${p.author_avatar}` : null,
    groupId: p.group_id,
    groupName: p.group_name,
    title: p.title,
    body: p.body,
    subject: p.subject,
    codeSnippet: p.code_snippet,
    codeLanguage: p.code_language,
    attachmentUrl: p.attachment_file_id ? `/api/files/${p.attachment_file_id}` : null,
    attachmentName: p.attachment_name,
    attachmentMime: p.attachment_mime,
    sharedDeck: sharedDeck
      ? {
          id: sharedDeck.id,
          title: sharedDeck.title,
          subject: sharedDeck.subject,
          cardCount: Number(sharedDeck.card_count || 0),
        }
      : null,
    likesCount: Number(likesCount),
    commentCount: Number(commentCount),
    liked,
    bookmarked,
    createdAt: p.created_at,
  };
}

router.get('/posts', (req: AuthRequest, res) => {
  const filter = String(req.query.filter || 'all');
  const groupId = String(req.query.groupId || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();

  let sql = `
    SELECT p.*, u.display_name AS author_name, u.major AS author_major,
           u.university AS author_university, u.avatar_file_id AS author_avatar,
           g.name AS group_name, g.visibility AS group_visibility
    FROM posts p
    INNER JOIN users u ON u.id = p.author_id
    LEFT JOIN study_groups g ON g.id = p.group_id
    WHERE (
      p.group_id IS NULL
      OR g.visibility = 'public'
      OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = p.group_id AND gm.user_id = ?)
    )
  `;
  const params: (string | number)[] = [req.user!.id];

  if (groupId) {
    sql += ` AND p.group_id = ?`;
    params.push(groupId);
  } else if (filter === 'bookmarked') {
    sql += ` AND EXISTS (SELECT 1 FROM post_bookmarks b WHERE b.post_id = p.id AND b.user_id = ?)`;
    params.push(req.user!.id);
  } else if (filter === 'decks') {
    sql += ` AND p.shared_deck_id IS NOT NULL`;
  } else if (filter === 'groups') {
    sql += ` AND p.group_id IS NOT NULL AND EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = p.group_id AND gm.user_id = ?)`;
    params.push(req.user!.id);
  }

  sql += ` ORDER BY p.created_at DESC LIMIT 80`;

  let rows = queryAll<Parameters<typeof hydratePost>[0]>(sql, params);
  if (q) {
    rows = rows.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.body.toLowerCase().includes(q) ||
        r.subject.toLowerCase().includes(q) ||
        r.author_name.toLowerCase().includes(q)
    );
  }

  res.json({ posts: rows.map((r) => hydratePost(r, req.user!.id)) });
});

router.post('/posts', mediaUpload.single('attachment'), (req: AuthRequest, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 140);
  const body = String(req.body?.body || '').trim().slice(0, 5000);
  const subject = String(req.body?.subject || 'General').trim().slice(0, 80);
  const codeSnippet = String(req.body?.codeSnippet || '').slice(0, 8000);
  const codeLanguage = String(req.body?.codeLanguage || '').trim().slice(0, 40);
  const groupIdRaw = String(req.body?.groupId || '').trim();
  const sharedDeckIdRaw = String(req.body?.sharedDeckId || '').trim();

  if (!body && !codeSnippet && !req.file && !sharedDeckIdRaw) {
    res.status(400).json({ error: 'Please write something, share code, attach a file, or select a flashcard deck.' });
    return;
  }

  let validGroupId: string | null = null;
  if (groupIdRaw) {
    const member = queryGet(
      `SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?`,
      [groupIdRaw, req.user!.id]
    );
    if (!member) {
      res.status(403).json({ error: 'Join this study group before posting inside it.' });
      return;
    }
    validGroupId = groupIdRaw;
  }

  let validDeckId: string | null = null;
  if (sharedDeckIdRaw) {
    const deck = queryGet<{ id: string }>(
      `SELECT id FROM flashcard_decks WHERE id = ? AND owner_id = ?`,
      [sharedDeckIdRaw, req.user!.id]
    );
    if (!deck) {
      res.status(404).json({ error: 'Flashcard deck not found.' });
      return;
    }
    validDeckId = deck.id;
    execute(`UPDATE flashcard_decks SET is_shared = 1, updated_at = ? WHERE id = ?`, [nowIso(), deck.id]);
  }

  let attachmentFileId: string | null = null;
  let attachmentName = '';
  let attachmentMime = '';
  if (req.file) {
    const mime = inferSafeMime(req.file);
    if (!IMAGE_MIMES.has(mime) && !DOCUMENT_MIMES.has(mime)) {
      res.status(400).json({ error: 'Allowed post attachments: images (PNG, JPEG, WebP, GIF), PDF, TXT, Markdown, CSV.' });
      return;
    }
    const saved = saveUploadedBuffer({
      ownerId: req.user!.id,
      originalName: req.file.originalname,
      mimeType: mime,
      buffer: req.file.buffer,
      scope: 'community',
    });
    attachmentFileId = saved.id;
    attachmentName = saved.originalName;
    attachmentMime = saved.mimeType;
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  execute(
    `INSERT INTO posts (id, author_id, group_id, title, body, subject, code_snippet, code_language, attachment_file_id, attachment_name, attachment_mime, shared_deck_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      req.user!.id,
      validGroupId,
      title,
      body,
      subject,
      codeSnippet,
      codeLanguage,
      attachmentFileId,
      attachmentName,
      attachmentMime,
      validDeckId,
      now,
      now,
    ]
  );

  const created = queryGet<Parameters<typeof hydratePost>[0]>(
    `SELECT p.*, u.display_name AS author_name, u.major AS author_major,
            u.university AS author_university, u.avatar_file_id AS author_avatar,
            g.name AS group_name
     FROM posts p
     INNER JOIN users u ON u.id = p.author_id
     LEFT JOIN study_groups g ON g.id = p.group_id
     WHERE p.id = ?`,
    [id]
  )!;

  res.status(201).json({ post: hydratePost(created, req.user!.id) });
});

router.delete('/posts/:id', (req: AuthRequest, res) => {
  const post = queryGet<{ id: string; author_id: string }>(`SELECT id, author_id FROM posts WHERE id = ?`, [
    req.params.id,
  ]);
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  if (post.author_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'You can only delete your own posts.' });
    return;
  }
  execute(`DELETE FROM posts WHERE id = ?`, [post.id]);
  res.json({ ok: true });
});

router.post('/posts/:id/like', (req: AuthRequest, res) => {
  const postId = req.params.id;
  const existing = queryGet(`SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?`, [postId, req.user!.id]);
  if (existing) {
    execute(`DELETE FROM post_likes WHERE post_id = ? AND user_id = ?`, [postId, req.user!.id]);
  } else {
    execute(`INSERT INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)`, [
      postId,
      req.user!.id,
      nowIso(),
    ]);
  }
  const count = queryGet<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM post_likes WHERE post_id = ?`, [postId])?.cnt || 0;
  res.json({ liked: !existing, likesCount: Number(count) });
});

router.post('/posts/:id/bookmark', (req: AuthRequest, res) => {
  const postId = req.params.id;
  const existing = queryGet(`SELECT 1 FROM post_bookmarks WHERE post_id = ? AND user_id = ?`, [postId, req.user!.id]);
  if (existing) {
    execute(`DELETE FROM post_bookmarks WHERE post_id = ? AND user_id = ?`, [postId, req.user!.id]);
  } else {
    execute(`INSERT INTO post_bookmarks (post_id, user_id, created_at) VALUES (?, ?, ?)`, [
      postId,
      req.user!.id,
      nowIso(),
    ]);
  }
  res.json({ bookmarked: !existing });
});

router.get('/posts/:id/comments', (req: AuthRequest, res) => {
  const rows = queryAll<{
    id: string;
    post_id: string;
    author_id: string;
    parent_comment_id: string | null;
    body: string;
    attachment_file_id: string | null;
    attachment_name: string;
    created_at: string;
    author_name: string;
    author_avatar: string | null;
  }>(
    `SELECT c.*, u.display_name AS author_name, u.avatar_file_id AS author_avatar
     FROM post_comments c
     INNER JOIN users u ON u.id = c.author_id
     WHERE c.post_id = ?
     ORDER BY c.created_at ASC`,
    [req.params.id]
  );

  res.json({
    comments: rows.map((c) => ({
      id: c.id,
      postId: c.post_id,
      authorId: c.author_id,
      authorName: c.author_name,
      authorAvatarUrl: c.author_avatar ? `/api/files/${c.author_avatar}` : null,
      parentCommentId: c.parent_comment_id,
      body: c.body,
      attachmentUrl: c.attachment_file_id ? `/api/files/${c.attachment_file_id}` : null,
      attachmentName: c.attachment_name,
      createdAt: c.created_at,
    })),
  });
});

router.post('/posts/:id/comments', mediaUpload.single('attachment'), (req: AuthRequest, res) => {
  const post = queryGet<{ id: string }>(`SELECT id FROM posts WHERE id = ?`, [req.params.id]);
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const body = String(req.body?.body || '').trim().slice(0, 2000);
  const parentCommentId = String(req.body?.parentCommentId || '').trim() || null;
  if (!body && !req.file) {
    res.status(400).json({ error: 'Please enter a comment or attach an image.' });
    return;
  }

  let attachmentFileId: string | null = null;
  let attachmentName = '';
  if (req.file) {
    const mime = inferSafeMime(req.file);
    if (!IMAGE_MIMES.has(mime)) {
      res.status(400).json({ error: 'Comment attachments must be PNG, JPEG, WebP, or GIF images.' });
      return;
    }
    const saved = saveUploadedBuffer({
      ownerId: req.user!.id,
      originalName: req.file.originalname,
      mimeType: mime,
      buffer: req.file.buffer,
      scope: 'community',
    });
    attachmentFileId = saved.id;
    attachmentName = saved.originalName;
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  execute(
    `INSERT INTO post_comments (id, post_id, author_id, parent_comment_id, body, attachment_file_id, attachment_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, post.id, req.user!.id, parentCommentId, body, attachmentFileId, attachmentName, now]
  );

  res.status(201).json({
    comment: {
      id,
      postId: post.id,
      authorId: req.user!.id,
      authorName: req.user!.display_name,
      authorAvatarUrl: req.user!.avatar_file_id ? `/api/files/${req.user!.avatar_file_id}` : null,
      parentCommentId,
      body,
      attachmentUrl: attachmentFileId ? `/api/files/${attachmentFileId}` : null,
      attachmentName,
      createdAt: now,
    },
  });
});

// Study Groups
const groupSchema = z.object({
  name: z.string().trim().min(2).max(100),
  subject: z.string().trim().max(80).optional().default('General'),
  description: z.string().trim().max(400).optional().default(''),
  visibility: z.enum(['public', 'private']).optional().default('public'),
});

router.get('/groups', (req: AuthRequest, res) => {
  const rows = queryAll<{
    id: string;
    creator_id: string;
    name: string;
    subject: string;
    description: string;
    visibility: string;
    invite_code: string | null;
    created_at: string;
    member_count: number;
    is_member: number;
  }>(
    `SELECT g.*,
            (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id) AS member_count,
            EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = g.id AND gm.user_id = ?) AS is_member
     FROM study_groups g
     WHERE g.visibility = 'public'
        OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = g.id AND gm.user_id = ?)
     ORDER BY g.created_at DESC`,
    [req.user!.id, req.user!.id]
  );

  res.json({
    groups: rows.map((g) => ({
      id: g.id,
      creatorId: g.creator_id,
      name: g.name,
      subject: g.subject,
      description: g.description,
      visibility: g.visibility,
      inviteCode: g.is_member ? g.invite_code : null,
      memberCount: Number(g.member_count || 0),
      isMember: Boolean(g.is_member),
      createdAt: g.created_at,
    })),
  });
});

router.post('/groups', (req: AuthRequest, res) => {
  const parsed = groupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid study group details.' });
    return;
  }
  const id = crypto.randomUUID();
  const inviteCode = generateInviteCode();
  const now = nowIso();
  execute(
    `INSERT INTO study_groups (id, creator_id, name, subject, description, visibility, invite_code, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, req.user!.id, parsed.data.name, parsed.data.subject, parsed.data.description, parsed.data.visibility, inviteCode, now]
  );
  execute(
    `INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'admin', ?)`,
    [id, req.user!.id, now]
  );

  res.status(201).json({
    group: {
      id,
      creatorId: req.user!.id,
      name: parsed.data.name,
      subject: parsed.data.subject,
      description: parsed.data.description,
      visibility: parsed.data.visibility,
      inviteCode,
      memberCount: 1,
      isMember: true,
      createdAt: now,
    },
  });
});

router.post('/groups/join-code', (req: AuthRequest, res) => {
  const code = String(req.body?.inviteCode || '').trim().toUpperCase();
  if (!code) {
    res.status(400).json({ error: 'Please enter an invite code.' });
    return;
  }
  const group = queryGet<{ id: string; name: string }>(`SELECT id, name FROM study_groups WHERE invite_code = ?`, [
    code,
  ]);
  if (!group) {
    res.status(404).json({ error: 'No study group matches that invite code.' });
    return;
  }
  execute(
    `INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
    [group.id, req.user!.id, nowIso()]
  );
  res.json({ ok: true, groupId: group.id, groupName: group.name });
});

router.post('/groups/:id/join', (req: AuthRequest, res) => {
  const group = queryGet<{ id: string; visibility: string }>(`SELECT id, visibility FROM study_groups WHERE id = ?`, [
    req.params.id,
  ]);
  if (!group) {
    res.status(404).json({ error: 'Study group not found.' });
    return;
  }
  if (group.visibility !== 'public') {
    res.status(403).json({ error: 'Private groups require an invite code.' });
    return;
  }
  execute(
    `INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
    [group.id, req.user!.id, nowIso()]
  );
  res.json({ ok: true });
});

router.post('/groups/:id/leave', (req: AuthRequest, res) => {
  execute(`DELETE FROM group_members WHERE group_id = ? AND user_id = ?`, [req.params.id, req.user!.id]);
  res.json({ ok: true });
});

router.get('/groups/:id/messages', (req: AuthRequest, res) => {
  const isMember = queryGet(`SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?`, [
    req.params.id,
    req.user!.id,
  ]);
  if (!isMember) {
    res.status(403).json({ error: 'Join this group to view its messages.' });
    return;
  }
  const rows = queryAll<{
    id: string;
    sender_id: string;
    body: string;
    created_at: string;
    sender_name: string;
    sender_avatar: string | null;
  }>(
    `SELECT m.id, m.sender_id, m.body, m.created_at, u.display_name AS sender_name, u.avatar_file_id AS sender_avatar
     FROM chat_messages m
     INNER JOIN users u ON u.id = m.sender_id
     WHERE m.room_type = 'group' AND m.room_id = ?
     ORDER BY m.created_at ASC
     LIMIT 200`,
    [req.params.id]
  );

  res.json({
    messages: rows.map((m) => ({
      id: m.id,
      roomType: 'group',
      roomId: req.params.id,
      senderId: m.sender_id,
      senderName: m.sender_name,
      senderAvatarUrl: m.sender_avatar ? `/api/files/${m.sender_avatar}` : null,
      body: m.body,
      createdAt: m.created_at,
    })),
  });
});

export default router;
