import crypto from 'crypto';
import type { IncomingMessage, Server } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { Modality, type LiveServerMessage } from '@google/genai';
import { execute, nowIso, queryAll, queryGet } from './db.ts';
import { extractTokenFromHeaders, getUserByToken, type DbUser } from './auth.ts';
import { liveAi } from './gemini.ts';

interface ChatClient {
  ws: WebSocket;
  user: DbUser;
  roomKey: string | null;
}

const rooms = new Map<string, Set<ChatClient>>();

function joinRoom(client: ChatClient, roomKey: string) {
  if (client.roomKey && rooms.has(client.roomKey)) {
    rooms.get(client.roomKey)!.delete(client);
    if (rooms.get(client.roomKey)!.size === 0) rooms.delete(client.roomKey);
  }
  client.roomKey = roomKey;
  if (!rooms.has(roomKey)) rooms.set(roomKey, new Set());
  rooms.get(roomKey)!.add(client);
}

function leaveRoom(client: ChatClient) {
  if (client.roomKey && rooms.has(client.roomKey)) {
    rooms.get(client.roomKey)!.delete(client);
    if (rooms.get(client.roomKey)!.size === 0) rooms.delete(client.roomKey);
  }
  client.roomKey = null;
}

function broadcastRoom(roomKey: string, payload: Record<string, unknown>) {
  const members = rooms.get(roomKey);
  if (!members) return;
  const serialized = JSON.stringify(payload);
  for (const client of members) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

function verifyRoomAccess(userId: string, roomType: string, roomId: string): boolean {
  if (roomType === 'group') {
    return Boolean(
      queryGet(`SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?`, [roomId, userId])
    );
  }
  if (roomType === 'booking') {
    return Boolean(
      queryGet(`SELECT 1 FROM tutor_bookings WHERE id = ? AND (student_id = ? OR tutor_user_id = ?)`, [
        roomId,
        userId,
        userId,
      ])
    );
  }
  return false;
}

function authenticateUpgrade(req: IncomingMessage): DbUser | null {
  const { token } = extractTokenFromHeaders({
    authorization: typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
    cookie: typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined,
  });
  return getUserByToken(token);
}

export function attachWebSockets(server: Server): void {
  const chatWss = new WebSocketServer({ noServer: true });
  const liveWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/ws/chat') {
      const user = authenticateUpgrade(req);
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      chatWss.handleUpgrade(req, socket, head, (ws) => {
        chatWss.emit('connection', ws, req, user);
      });
    } else if (url.pathname === '/ws/live-voice') {
      const user = authenticateUpgrade(req);
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      liveWss.handleUpgrade(req, socket, head, (ws) => {
        liveWss.emit('connection', ws, req, user, url);
      });
    }
    // Note: ignore unrelated WS paths (such as Vite HMR)
  });

  // Real-time community / study group / tutor booking chat
  chatWss.on('connection', (ws: WebSocket, _req: IncomingMessage, user: DbUser) => {
    const client: ChatClient = { ws, user, roomKey: null };

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          roomType?: string;
          roomId?: string;
          body?: string;
        };

        if (msg.type === 'join' && msg.roomType && msg.roomId) {
          if (!verifyRoomAccess(user.id, msg.roomType, msg.roomId)) {
            ws.send(JSON.stringify({ type: 'error', error: 'You do not have access to this room.' }));
            return;
          }
          const key = `${msg.roomType}:${msg.roomId}`;
          joinRoom(client, key);
          ws.send(JSON.stringify({ type: 'joined', roomType: msg.roomType, roomId: msg.roomId }));
          return;
        }

        if (msg.type === 'message' && msg.roomType && msg.roomId) {
          const cleanBody = String(msg.body || '').trim().slice(0, 3000);
          if (!cleanBody) return;
          if (!verifyRoomAccess(user.id, msg.roomType, msg.roomId)) {
            ws.send(JSON.stringify({ type: 'error', error: 'Not authorized to post in this room.' }));
            return;
          }
          const id = crypto.randomUUID();
          const createdAt = nowIso();
          execute(
            `INSERT INTO chat_messages (id, room_type, room_id, sender_id, body, attachment_file_id, attachment_name, created_at)
             VALUES (?, ?, ?, ?, ?, NULL, '', ?)`,
            [id, msg.roomType, msg.roomId, user.id, cleanBody, createdAt]
          );
          const key = `${msg.roomType}:${msg.roomId}`;
          broadcastRoom(key, {
            type: 'message',
            message: {
              id,
              roomType: msg.roomType,
              roomId: msg.roomId,
              senderId: user.id,
              senderName: user.display_name,
              senderAvatarUrl: user.avatar_file_id ? `/api/files/${user.avatar_file_id}` : null,
              body: cleanBody,
              createdAt,
            },
          });
        }
      } catch (err) {
        console.error('Chat WS error:', err);
      }
    });

    ws.on('close', () => leaveRoom(client));
    ws.on('error', () => leaveRoom(client));
  });

  // Real-time Gemini Live Voice AI proxy (gemini-4-live)
  liveWss.on('connection', async (clientWs: WebSocket, _req: IncomingMessage, user: DbUser, url: URL) => {
    const requestedVoice = url.searchParams.get('voice') || 'Zephyr';
    const allowedVoices = new Set(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir']);
    const voiceName = allowedVoices.has(requestedVoice) ? requestedVoice : 'Zephyr';
    const docId = url.searchParams.get('documentId') || '';
    const level = url.searchParams.get('level') || user.knowledge_level || 'undergraduate';

    let docSummaryContext = '';
    if (docId) {
      const doc = queryGet<{ id: string; title: string; subject: string; summary: string }>(
        `SELECT id, title, subject, summary FROM documents WHERE id = ? AND owner_id = ?`,
        [docId, user.id]
      );
      if (doc) {
        const firstPages = queryAll<{ page_number: number; content: string }>(
          `SELECT page_number, content FROM document_pages WHERE document_id = ? ORDER BY page_number ASC LIMIT 6`,
          [doc.id]
        );
        docSummaryContext = `\n\nThe student is currently studying "${doc.title}" (${doc.subject}).\nSummary: ${doc.summary.slice(0, 2000)}\nSample pages:\n${firstPages
          .map((p) => `[Page ${p.page_number}] ${p.content.slice(0, 700)}`)
          .join('\n')}`;
      }
    }

    const systemInstruction = `You are Lumina, a warm, articulate real-time university voice tutor speaking to a ${level} student. Keep spoken explanations clear, conversational, structured, and easy to interrupt. Explain difficult concepts step by step, invite follow-up questions, and mention page numbers when referencing the attached document.${docSummaryContext}`;

    let closed = false;
    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;

    try {
      session = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction,
        },
        callbacks: {
          onopen: () => {
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: 'ready', voice: voiceName }));
            }
          },
          onmessage: (message: LiveServerMessage) => {
            if (closed || clientWs.readyState !== WebSocket.OPEN) return;
            const sc = message.serverContent;
            if (sc?.inputTranscription?.text) {
              clientWs.send(JSON.stringify({ type: 'input_transcript', text: sc.inputTranscription.text }));
            }
            if (sc?.outputTranscription?.text) {
              clientWs.send(JSON.stringify({ type: 'output_transcript', text: sc.outputTranscription.text }));
            }
            for (const part of sc?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ type: 'audio', audio: part.inlineData.data }));
              }
            }
            if (sc?.interrupted) {
              clientWs.send(JSON.stringify({ type: 'interrupted' }));
            }
            if (sc?.turnComplete) {
              clientWs.send(JSON.stringify({ type: 'turn_complete' }));
            }
          },
          onerror: (err: unknown) => {
            console.error('Gemini Live error:', err);
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: 'error',
                  error: 'Voice session encountered an error. Check your microphone and GEMINI_API_KEY configuration.',
                })
              );
            }
          },
          onclose: () => {
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: 'closed' }));
            }
          },
        },
      });
    } catch (err) {
      console.error('Failed to connect Gemini Live:', err);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            error: 'Could not start real-time voice session right now. Please try again or use text/dictation mode.',
          })
        );
        clientWs.close();
      }
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session || closed) return;
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; audio?: string; text?: string };
        if (msg.audio) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.text) {
          session.sendRealtimeInput({ text: msg.text });
        }
      } catch {
        // ignore malformed frames
      }
    });

    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        session?.close();
      } catch {
        // ignore
      }
    };

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);
  });
}
