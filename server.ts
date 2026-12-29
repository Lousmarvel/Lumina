import 'dotenv/config';
import http from 'http';
import path from 'path';
import express from 'express';
import { initDb, queryGet } from './server/db.ts';
import { requireAuth, type AuthRequest } from './server/auth.ts';
import { getStoredFile } from './server/storage.ts';
import { attachWebSockets } from './server/ws.ts';
import authRoutes from './server/routes/auth.ts';
import documentRoutes from './server/routes/documents.ts';
import tutorRoutes from './server/routes/tutor.ts';
import flashcardRoutes from './server/routes/flashcards.ts';
import examRoutes from './server/routes/exams.ts';
import communityRoutes from './server/routes/community.ts';
import marketplaceRoutes from './server/routes/marketplace.ts';
import dashboardRoutes from './server/routes/dashboard.ts';

async function bootstrap() {
  await initDb();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  // Mount API routes
  app.use('/api/auth', authRoutes);
  app.use('/api/documents', documentRoutes);
  app.use('/api/tutor', tutorRoutes);
  app.use('/api/flashcards', flashcardRoutes);
  app.use('/api/exams', examRoutes);
  app.use('/api/community', communityRoutes);
  app.use('/api/marketplace', marketplaceRoutes);
  app.use('/api/dashboard', dashboardRoutes);

  // Secure authenticated file download endpoint
  app.get('/api/files/:id', requireAuth, (req: AuthRequest, res) => {
    const found = getStoredFile(req.params.id);
    if (!found) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const { record, absPath } = found;
    const isOwner = record.owner_id === req.user!.id;
    const isAdmin = req.user!.role === 'admin';
    if (!isOwner && !isAdmin && record.scope === 'private') {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (record.scope === 'community' && !isOwner && !isAdmin) {
      // Allow authenticated community members to view attachments on public posts or joined group posts
      const post = queryGet<{ group_id: string | null }>(
        `SELECT group_id FROM posts WHERE attachment_file_id = ? LIMIT 1`,
        [record.id]
      );
      if (post?.group_id) {
        const group = queryGet<{ visibility: string }>(`SELECT visibility FROM study_groups WHERE id = ?`, [
          post.group_id,
        ]);
        const isMember = queryGet(`SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?`, [
          post.group_id,
          req.user!.id,
        ]);
        if (group?.visibility === 'private' && !isMember) {
          res.status(403).json({ error: 'Access denied.' });
          return;
        }
      }
    }

    res.setHeader('Content-Type', record.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(record.original_name)}"`
    );
    res.sendFile(absPath);
  });

  // Global error handler (handles multer limit errors cleanly)
  app.use((err: Error, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    console.error('Server error:', err);
    if (err.message?.includes('File too large')) {
      res.status(413).json({ error: 'File exceeds the maximum upload size limit.' });
      return;
    }
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  const isProduction = process.env.NODE_ENV === 'production';
  const server = http.createServer(app);
  attachWebSockets(server);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Lumina Study server listening on http://0.0.0.0:${port}`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
