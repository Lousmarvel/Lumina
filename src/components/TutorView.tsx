import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Plus,
  Send,
  Paperclip,
  Mic,
  Square,
  Volume2,
  Trash2,
  FileText,
  AudioLines,
  Loader2,
  X,
} from 'lucide-react';
import { apiRequest, formatRelativeTime } from '../lib/api.ts';
import { ASSETS } from '../lib/assets.ts';
import type { DocumentSummary, TutorConversation, TutorMessage } from '../lib/types.ts';
import { MarkdownContent } from './MarkdownContent.tsx';
import { useToast } from './Toast.tsx';

interface TutorViewProps {
  initialDocumentId: string | null;
  onConsumeInitialDocument: () => void;
  onOpenVoiceStudio: (docId?: string | null) => void;
  defaultKnowledgeLevel: 'foundational' | 'undergraduate' | 'graduate';
}

export function TutorView({
  initialDocumentId,
  onConsumeInitialDocument,
  onOpenVoiceStudio,
  defaultKnowledgeLevel,
}: TutorViewProps) {
  const { notify } = useToast();
  const [conversations, setConversations] = useState<TutorConversation[]>([]);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [activeConv, setActiveConv] = useState<TutorConversation | null>(null);
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const [input, setInput] = useState('');
  const [attachment, setAttachment] = useState<File | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Voice dictation & TTS state
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [loadingTtsId, setLoadingTtsId] = useState<string | null>(null);
  const [speechRate, setSpeechRate] = useState(1.0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const loadConversations = useCallback(async () => {
    setLoadingList(true);
    try {
      const [convRes, docRes] = await Promise.all([
        apiRequest<{ conversations: TutorConversation[] }>('/api/tutor/conversations'),
        apiRequest<{ documents: DocumentSummary[] }>('/api/documents'),
      ]);
      setConversations(convRes.conversations);
      setDocuments(docRes.documents);
      return convRes.conversations;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load tutor workspace.', 'error');
      return [];
    } finally {
      setLoadingList(false);
    }
  }, [notify]);

  const openConversation = useCallback(
    async (id: string) => {
      setLoadingMsgs(true);
      try {
        const res = await apiRequest<{ conversation: TutorConversation; messages: TutorMessage[] }>(
          `/api/tutor/conversations/${id}`
        );
        setActiveConv(res.conversation);
        setMessages(res.messages);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not open conversation.', 'error');
      } finally {
        setLoadingMsgs(false);
      }
    },
    [notify]
  );

  const createConversation = useCallback(
    async (docId?: string | null) => {
      try {
        const res = await apiRequest<{ conversation: TutorConversation }>('/api/tutor/conversations', {
          method: 'POST',
          body: JSON.stringify({
            documentId: docId || null,
            knowledgeLevel: defaultKnowledgeLevel,
          }),
        });
        setConversations((prev) => [res.conversation, ...prev]);
        setActiveConv(res.conversation);
        setMessages([]);
        return res.conversation;
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not start conversation.', 'error');
        return null;
      }
    },
    [defaultKnowledgeLevel, notify]
  );

  useEffect(() => {
    (async () => {
      const list = await loadConversations();
      if (initialDocumentId) {
        await createConversation(initialDocumentId);
        onConsumeInitialDocument();
      } else if (list.length > 0 && !activeConv) {
        await openConversation(list[0].id);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDocumentId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speechRate;
    }
  }, [speechRate]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      audioRef.current?.pause();
    };
  }, []);

  const stopSpeech = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setSpeakingId(null);
  };

  const handleReadAloud = async (msg: TutorMessage) => {
    if (speakingId === msg.id) {
      stopSpeech();
      return;
    }
    stopSpeech();
    setLoadingTtsId(msg.id);
    try {
      const res = await apiRequest<{ audioBase64: string; mimeType: string }>('/api/tutor/voice/tts', {
        method: 'POST',
        body: JSON.stringify({ text: msg.content, voice: 'Kore' }),
      });
      const audio = new Audio(`data:${res.mimeType};base64,${res.audioBase64}`);
      audio.playbackRate = speechRate;
      audio.onended = () => {
        setSpeakingId(null);
        audioRef.current = null;
      };
      audio.onerror = () => {
        setSpeakingId(null);
        notify('Could not play synthesized audio.', 'error');
      };
      audioRef.current = audio;
      setSpeakingId(msg.id);
      await audio.play();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Speech synthesis unavailable.', 'error');
    } finally {
      setLoadingTtsId(null);
    }
  };

  const toggleRecording = async () => {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' });
        if (blob.size < 400) return;
        setTranscribing(true);
        try {
          const form = new FormData();
          form.append('audio', blob, 'dictation.webm');
          const res = await apiRequest<{ text: string }>('/api/tutor/voice/transcribe', {
            method: 'POST',
            body: form,
          });
          if (res.text) {
            setInput((prev) => (prev ? `${prev} ${res.text}` : res.text));
          }
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Could not transcribe audio.', 'error');
        } finally {
          setTranscribing(false);
        }
      };
      recorderRef.current = mr;
      mr.start();
      setRecording(true);
    } catch {
      notify('Microphone permission is required for voice dictation.', 'error');
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (streaming || (!input.trim() && !attachment)) return;

    let conv = activeConv;
    if (!conv) {
      conv = await createConversation(null);
      if (!conv) return;
    }

    const text = input.trim();
    const fileToSend = attachment;
    setInput('');
    setAttachment(null);
    setStreaming(true);
    setStreamingText('');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const form = new FormData();
      form.append('content', text);
      if (fileToSend) form.append('attachment', fileToSend);

      const res = await fetch(`/api/tutor/conversations/${conv.id}/messages`, {
        method: 'POST',
        headers: { 'X-Requested-With': 'LuminaStudy' },
        credentials: 'include',
        body: form,
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        let msg = 'Failed to reach AI tutor.';
        try {
          const errJson = await res.json();
          if (errJson?.error) msg = errJson.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const ev of events) {
          const line = ev.trim();
          if (!line.startsWith('data: ')) continue;
          const payload = JSON.parse(line.slice(6));
          if (payload.type === 'user_saved') {
            setMessages((prev) => [...prev, payload.message]);
          } else if (payload.type === 'delta') {
            setStreamingText((prev) => prev + payload.text);
          } else if (payload.type === 'done') {
            setMessages((prev) => [...prev, payload.message]);
            setStreamingText('');
            loadConversations();
          } else if (payload.type === 'error') {
            notify(payload.error || 'Tutor response failed.', 'error');
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        notify(err instanceof Error ? err.message : 'Connection interrupted.', 'error');
      }
    } finally {
      setStreaming(false);
      setStreamingText('');
      abortRef.current = null;
    }
  };

  const handleUpdateLevel = async (level: 'foundational' | 'undergraduate' | 'graduate') => {
    if (!activeConv) return;
    setActiveConv({ ...activeConv, knowledgeLevel: level });
    try {
      await apiRequest(`/api/tutor/conversations/${activeConv.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ knowledgeLevel: level }),
      });
    } catch {
      notify('Could not update explanation level.', 'error');
    }
  };

  const handleUpdateDoc = async (docId: string) => {
    if (!activeConv) return;
    const nextDocId = docId || null;
    const docTitle = documents.find((d) => d.id === nextDocId)?.title || null;
    setActiveConv({ ...activeConv, documentId: nextDocId, documentTitle: docTitle });
    try {
      await apiRequest(`/api/tutor/conversations/${activeConv.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ documentId: nextDocId }),
      });
      notify(nextDocId ? `Grounded in "${docTitle}".` : 'Removed document context.', 'info');
    } catch {
      notify('Could not update document reference.', 'error');
    }
  };

  const handleDeleteConv = async (id: string) => {
    try {
      await apiRequest(`/api/tutor/conversations/${id}`, { method: 'DELETE' });
      const remaining = conversations.filter((c) => c.id !== id);
      setConversations(remaining);
      if (activeConv?.id === id) {
        if (remaining[0]) openConversation(remaining[0].id);
        else {
          setActiveConv(null);
          setMessages([]);
        }
      }
    } catch {
      notify('Could not delete conversation.', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[calc(100vh-8.5rem)]">
      {/* Left Conversation History */}
      <aside className="lg:col-span-3 flex flex-col rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] overflow-hidden max-h-[300px] lg:max-h-[calc(100vh-8.5rem)]">
        <div className="p-3.5 border-b border-[#E4E0D8] dark:border-[#283341] flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">Sessions</span>
          <button
            type="button"
            onClick={() => createConversation(null)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            New
          </button>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-[#E4E0D8]/70 dark:divide-[#283341]/70">
          {loadingList ? (
            <div className="p-4 space-y-2.5">
              <div className="h-10 rounded bg-[#EFECE6] dark:bg-[#1E2733] animate-pulse" />
              <div className="h-10 rounded bg-[#EFECE6] dark:bg-[#1E2733] animate-pulse" />
            </div>
          ) : conversations.length === 0 ? (
            <p className="p-4 text-xs text-[#57534E] dark:text-[#9AA5B4]">
              No tutoring conversations yet. Ask a question to begin.
            </p>
          ) : (
            conversations.map((c) => (
              <div
                key={c.id}
                onClick={() => openConversation(c.id)}
                className={`group flex items-start justify-between gap-2 px-3.5 py-3 cursor-pointer transition-colors ${
                  activeConv?.id === c.id
                    ? 'bg-[#EFECE6] dark:bg-[#1E2733]'
                    : 'hover:bg-[#F7F6F2] dark:hover:bg-[#1E2733]/50'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{c.title}</p>
                  <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-0.5 truncate">
                    {c.documentTitle ? `${c.documentTitle} · ` : ''}
                    {formatRelativeTime(c.updatedAt)}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Delete session"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteConv(c.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1 text-[#57534E] hover:text-red-600 dark:text-[#9AA5B4] dark:hover:text-red-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Main Tutor Chat Workspace */}
      <section className="lg:col-span-9 flex flex-col rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] overflow-hidden max-h-[calc(100vh-8.5rem)] min-h-[520px]">
        {/* Toolbar */}
        <div className="px-4 py-3 border-b border-[#E4E0D8] dark:border-[#283341] flex flex-wrap items-center justify-between gap-3 bg-[#F7F6F2]/60 dark:bg-[#0F141A]/40">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Explanation level"
              value={activeConv?.knowledgeLevel || defaultKnowledgeLevel}
              onChange={(e) =>
                handleUpdateLevel(e.target.value as 'foundational' | 'undergraduate' | 'graduate')
              }
              disabled={!activeConv}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none disabled:opacity-60"
            >
              <option value="foundational">Foundational level</option>
              <option value="undergraduate">Undergraduate level</option>
              <option value="graduate">Graduate / Research level</option>
            </select>
            <select
              aria-label="Attach reference document"
              value={activeConv?.documentId || ''}
              onChange={(e) => handleUpdateDoc(e.target.value)}
              disabled={!activeConv}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none max-w-[220px] truncate disabled:opacity-60"
            >
              <option value="">No document attached</option>
              {documents.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-3">
            <label className="hidden sm:flex items-center gap-1.5 text-xs text-[#57534E] dark:text-[#9AA5B4] tabular-nums">
              <span>Speed {speechRate.toFixed(2)}×</span>
              <input
                type="range"
                min={0.75}
                max={2}
                step={0.25}
                value={speechRate}
                onChange={(e) => setSpeechRate(Number(e.target.value))}
                className="w-16 accent-[#0F5C5C] dark:accent-[#38B2AC]"
              />
            </label>
            <button
              type="button"
              onClick={() => onOpenVoiceStudio(activeConv?.documentId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733] text-xs font-medium whitespace-nowrap"
            >
              <AudioLines className="w-3.5 h-3.5 text-[#0F5C5C] dark:text-[#38B2AC]" />
              Live Voice
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {loadingMsgs ? (
            <div className="flex items-center justify-center h-40">
              <Loader2 className="w-5 h-5 animate-spin text-[#0F5C5C] dark:text-[#38B2AC]" />
            </div>
          ) : messages.length === 0 && !streamingText ? (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center max-w-2xl mx-auto py-8">
              <div className="md:col-span-5 overflow-hidden rounded-xl border border-[#E4E0D8] dark:border-[#283341]">
                <img
                  src={ASSETS.readingAlcove}
                  alt="Quiet sunlit reading alcove with open textbook"
                  referrerPolicy="no-referrer"
                  className="w-full h-44 object-cover"
                />
              </div>
              <div className="md:col-span-7">
                <h2 className="font-display text-2xl font-medium">What are we working through today?</h2>
                <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-2 leading-relaxed">
                  Paste a problem, attach a diagram photo, or link an uploaded lecture PDF for step-by-step explanations grounded in exact pages.
                </p>
                <div className="flex flex-wrap gap-2 mt-4">
                  {[
                    'Derive Bayes theorem with an intuitive example',
                    'Explain eigenvalues geometrically',
                    'Walk through membrane potential step by step',
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => setInput(prompt)}
                      className="text-left text-xs px-3 py-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#283341] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733]"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <>
              {messages.map((m) => (
                <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                  <div
                    className={
                      m.role === 'user'
                        ? 'max-w-[82%] rounded-xl px-4 py-3 bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A]'
                        : 'max-w-[92%] w-full'
                    }
                  >
                    {m.attachmentUrl && (
                      <div className="mb-2">
                        {m.attachmentMime.startsWith('image/') ? (
                          <img
                            src={m.attachmentUrl}
                            alt={m.attachmentName || 'Uploaded attachment'}
                            referrerPolicy="no-referrer"
                            className="max-h-56 rounded-lg border border-black/10"
                          />
                        ) : (
                          <a
                            href={m.attachmentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs underline"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            {m.attachmentName}
                          </a>
                        )}
                      </div>
                    )}
                    {m.role === 'user' ? (
                      <p className="text-sm whitespace-pre-wrap leading-relaxed">{m.content}</p>
                    ) : (
                      <div className="border-b border-[#E4E0D8]/70 dark:border-[#283341]/70 pb-5">
                        <MarkdownContent content={m.content} />
                        <div className="flex flex-wrap items-center gap-3 mt-3 text-xs text-[#57534E] dark:text-[#9AA5B4]">
                          <button
                            type="button"
                            onClick={() => handleReadAloud(m)}
                            disabled={loadingTtsId === m.id}
                            className="inline-flex items-center gap-1 hover:text-[#0F5C5C] dark:hover:text-[#38B2AC]"
                          >
                            {loadingTtsId === m.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : speakingId === m.id ? (
                              <Square className="w-3.5 h-3.5" />
                            ) : (
                              <Volume2 className="w-3.5 h-3.5" />
                            )}
                            {speakingId === m.id ? 'Stop' : 'Read aloud'}
                          </button>
                          {m.citedPages.length > 0 && (
                            <span className="font-mono tabular-nums">
                              Sources: {m.citedPages.map((p) => `p. ${p}`).join(' · ')}
                            </span>
                          )}
                          {m.isVoice && <span>Voice transcript</span>}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {streaming && (
                <div className="max-w-[92%] w-full">
                  {streamingText ? (
                    <MarkdownContent content={streamingText} />
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-[#57534E] dark:text-[#9AA5B4]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Thinking through your question…
                    </div>
                  )}
                </div>
              )}
              <div ref={bottomRef} />
            </>
          )}
        </div>

        {/* Composer */}
        <form onSubmit={handleSend} className="p-4 border-t border-[#E4E0D8] dark:border-[#283341] bg-[#F7F6F2]/50 dark:bg-[#0F141A]/40">
          {attachment && (
            <div className="flex items-center gap-2 mb-2 text-xs text-[#57534E] dark:text-[#9AA5B4]">
              <Paperclip className="w-3.5 h-3.5" />
              <span className="truncate max-w-xs">{attachment.name}</span>
              <button
                type="button"
                aria-label="Remove attachment"
                onClick={() => setAttachment(null)}
                className="hover:text-red-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.txt,.md"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setAttachment(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach image or note"
              className="w-10 h-10 flex items-center justify-center rounded-lg border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733] shrink-0"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={toggleRecording}
              disabled={transcribing}
              aria-label={recording ? 'Stop recording' : 'Dictate question'}
              className={`w-10 h-10 flex items-center justify-center rounded-lg border shrink-0 transition-colors ${
                recording
                  ? 'border-red-500 bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400'
                  : 'border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733]'
              }`}
            >
              {transcribing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : recording ? (
                <Square className="w-4 h-4" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={recording ? 'Listening… click stop to transcribe' : 'Ask a follow-up question or paste a problem…'}
              className="flex-1 px-3.5 py-2.5 text-sm rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none resize-none max-h-36 focus:border-[#0F5C5C] dark:focus:border-[#38B2AC]"
            />
            {streaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="h-10 px-4 rounded-lg border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] text-xs font-medium shrink-0"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() && !attachment}
                className="h-10 px-4 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
