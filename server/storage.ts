import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { execute, queryGet, nowIso } from './db.ts';

export const STORAGE_DIR = path.resolve(process.env.STORAGE_DIR || path.join(process.cwd(), 'storage'));

function ensureStorageDir() {
  if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, { recursive: true });
  }
}

export const DOCUMENT_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/octet-stream', // checked by extension fallback
]);

export const IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

export const AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/ogg',
  'audio/mp4',
]);

export function sanitizeFilename(name: string): string {
  return path
    .basename(name || 'file')
    .replace(/[^\w.\- ()]/g, '_')
    .slice(0, 120);
}

export function inferSafeMime(file: Express.Multer.File): string {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (file.mimetype === 'application/octet-stream' || !file.mimetype) {
    if (ext === '.pdf') return 'application/pdf';
    if (ext === '.md' || ext === '.markdown') return 'text/markdown';
    if (ext === '.txt') return 'text/plain';
    if (ext === '.csv') return 'text/csv';
    if (ext === '.png') return 'image/png';
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if (ext === '.webp') return 'image/webp';
  }
  return file.mimetype.toLowerCase();
}

export function saveUploadedBuffer(params: {
  ownerId: string;
  originalName: string;
  mimeType: string;
  buffer: Buffer;
  scope: 'private' | 'community' | 'public';
}): { id: string; originalName: string; mimeType: string; sizeBytes: number } {
  ensureStorageDir();
  const id = crypto.randomUUID();
  const safeOriginal = sanitizeFilename(params.originalName);
  const ext = path.extname(safeOriginal).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10);
  const diskName = `${id}${ext || ''}`;
  const resolved = path.resolve(STORAGE_DIR, diskName);
  if (!resolved.startsWith(STORAGE_DIR + path.sep)) {
    throw new Error('Invalid file storage path');
  }
  fs.writeFileSync(resolved, params.buffer);
  execute(
    `INSERT INTO uploaded_files (id, owner_id, original_name, mime_type, size_bytes, disk_name, scope, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, params.ownerId, safeOriginal, params.mimeType, params.buffer.length, diskName, params.scope, nowIso()]
  );
  return {
    id,
    originalName: safeOriginal,
    mimeType: params.mimeType,
    sizeBytes: params.buffer.length,
  };
}

export interface StoredFileRecord {
  id: string;
  owner_id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  disk_name: string;
  scope: string;
  created_at: string;
}

export function getStoredFile(fileId: string): { record: StoredFileRecord; absPath: string } | null {
  const record = queryGet<StoredFileRecord>(`SELECT * FROM uploaded_files WHERE id = ?`, [fileId]);
  if (!record) return null;
  const absPath = path.resolve(STORAGE_DIR, path.basename(record.disk_name));
  if (!absPath.startsWith(STORAGE_DIR + path.sep)) return null;
  if (!fs.existsSync(absPath)) return null;
  return { record, absPath };
}

export function deleteStoredFile(fileId: string | null | undefined): void {
  if (!fileId) return;
  const record = queryGet<StoredFileRecord>(`SELECT * FROM uploaded_files WHERE id = ?`, [fileId]);
  if (record) {
    const absPath = path.resolve(STORAGE_DIR, path.basename(record.disk_name));
    if (absPath.startsWith(STORAGE_DIR + path.sep) && fs.existsSync(absPath)) {
      try {
        fs.unlinkSync(absPath);
      } catch {
        // ignore missing file
      }
    }
    execute(`DELETE FROM uploaded_files WHERE id = ?`, [fileId]);
  }
}

export function validateExternalUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Please enter a valid URL starting with https:// or http://');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// links are allowed');
  }
  return parsed.toString();
}

export const docUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

export const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

export const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});
