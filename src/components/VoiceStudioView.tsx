import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff, PhoneCall, Volume2, Square, Save, Loader2 } from 'lucide-react';
import { apiRequest, getWsUrl } from '../lib/api.ts';
import type { DocumentSummary, TutorConversation } from '../lib/types.ts';
import { useToast } from './Toast.tsx';

interface VoiceStudioViewProps {
  initialDocumentId?: string | null;
  defaultKnowledgeLevel: 'foundational' | 'undergraduate' | 'graduate';
}

interface TranscriptLine {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

function pcmFloat32ToBase64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64PcmToFloat32(base64: string): Float32Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 0x8000;
  }
  return float32;
}

export function VoiceStudioView({ initialDocumentId, defaultKnowledgeLevel }: VoiceStudioViewProps) {
  const { notify } = useToast();
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [documentId, setDocumentId] = useState<string>(initialDocumentId || '');
  const [voice, setVoice] = useState<'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir'>('Zephyr');
  const [level, setLevel] = useState<'foundational' | 'undergraduate' | 'graduate'>(defaultKnowledgeLevel);
  const [speakingRate, setSpeakingRate] = useState(1.0);

  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'error'>('idle');
  const [muted, setMuted] = useState(false);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [playingLineId, setPlayingLineId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const mutedRef = useRef(false);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const playbackAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    if (playbackAudioRef.current) {
      playbackAudioRef.current.playbackRate = speakingRate;
    }
  }, [speakingRate]);

  useEffect(() => {
    apiRequest<{ documents: DocumentSummary[] }>('/api/documents')
      .then((res) => setDocuments(res.documents))
      .catch(() => {});
  }, []);

  const stopAllPlayback = () => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current = [];
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    }
    setAiSpeaking(false);
  };

  const cleanupSession = () => {
    stopAllPlayback();
    processorRef.current?.disconnect();
    processorRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    inputCtxRef.current?.close().catch(() => {});
    inputCtxRef.current = null;
    outputCtxRef.current?.close().catch(() => {});
    outputCtxRef.current = null;
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setStatus('idle');
    setMuted(false);
  };

  useEffect(() => {
    return () => {
      cleanupSession();
      playbackAudioRef.current?.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const appendTranscript = (role: 'user' | 'assistant', chunk: string) => {
    if (!chunk.trim()) return;
    setTranscript((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role) {
        return [...prev.slice(0, -1), { ...last, text: `${last.text} ${chunk}`.replace(/\s+/g, ' ').trim() }];
      }
      return [...prev, { id: `${Date.now()}-${Math.random()}`, role, text: chunk.trim() }];
    });
  };

  const schedulePcmPlayback = (base64: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    const float32 = base64PcmToFloat32(base64);
    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = speakingRate;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration / speakingRate;

    activeSourcesRef.current.push(source);
    setAiSpeaking(true);
    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0) setAiSpeaking(false);
    };
  };

  const startLiveSession = async () => {
    if (status === 'connecting' || status === 'live') return;
    setErrorMsg('');
    setStatus('connecting');

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = micStream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      await outputCtx.resume();
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;

      const params = new URLSearchParams({ voice, level });
      if (documentId) params.set('documentId', documentId);

      const ws = new WebSocket(getWsUrl(`/ws/live-voice?${params.toString()}`));
      wsRef.current = ws;

      ws.onopen = () => {
        const source = inputCtx.createMediaStreamSource(micStream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        source.connect(processor);
        processor.connect(inputCtx.destination);
        processorRef.current = processor;

        processor.onaudioprocess = (ev) => {
          if (mutedRef.current || ws.readyState !== WebSocket.OPEN) return;
          const samples = ev.inputBuffer.getChannelData(0);
          const base64 = pcmFloat32ToBase64(samples);
          ws.send(JSON.stringify({ audio: base64 }));
        };
      };

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'ready') {
          setStatus('live');
        } else if (msg.type === 'audio' && msg.audio) {
          schedulePcmPlayback(msg.audio);
        } else if (msg.type === 'input_transcript' && msg.text) {
          appendTranscript('user', msg.text);
        } else if (msg.type === 'output_transcript' && msg.text) {
          appendTranscript('assistant', msg.text);
        } else if (msg.type === 'interrupted') {
          stopAllPlayback();
        } else if (msg.type === 'error') {
          setErrorMsg(msg.error || 'Voice session error.');
          setStatus('error');
        } else if (msg.type === 'closed') {
          cleanupSession();
        }
      };

      ws.onerror = () => {
        setErrorMsg('WebSocket voice connection failed. Please try again.');
        cleanupSession();
        setStatus('error');
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          cleanupSession();
        }
      };
    } catch {
      setErrorMsg('Microphone permission was denied. Allow microphone access in your browser to start live voice tutoring.');
      cleanupSession();
      setStatus('error');
    }
  };

  const replayLineTts = async (line: TranscriptLine) => {
    if (playingLineId === line.id) {
      playbackAudioRef.current?.pause();
      playbackAudioRef.current = null;
      setPlayingLineId(null);
      return;
    }
    playbackAudioRef.current?.pause();
    setPlayingLineId(line.id);
    try {
      const res = await apiRequest<{ audioBase64: string; mimeType: string }>('/api/tutor/voice/tts', {
        method: 'POST',
        body: JSON.stringify({ text: line.text, voice }),
      });
      const audio = new Audio(`data:${res.mimeType};base64,${res.audioBase64}`);
      audio.playbackRate = speakingRate;
      audio.onended = () => setPlayingLineId(null);
      playbackAudioRef.current = audio;
      await audio.play();
    } catch (err) {
      setPlayingLineId(null);
      notify(err instanceof Error ? err.message : 'TTS playback failed.', 'error');
    }
  };

  const saveTranscript = async () => {
    if (transcript.length === 0 || saving) return;
    setSaving(true);
    try {
      const convRes = await apiRequest<{ conversation: TutorConversation }>('/api/tutor/conversations', {
        method: 'POST',
        body: JSON.stringify({
          title: `Voice Session — ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`,
          documentId: documentId || null,
          knowledgeLevel: level,
        }),
      });
      await apiRequest(`/api/tutor/conversations/${convRes.conversation.id}/transcript`, {
        method: 'POST',
        body: JSON.stringify({
          turns: transcript.map((t) => ({ role: t.role, text: t.text })),
        }),
      });
      notify('Transcript saved to your AI Tutor history.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save transcript.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight">Voice AI Studio</h1>
        <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1">
          Hold real-time, interruptible spoken conversations with your tutor and keep full transcripts.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Controls & Live Stage */}
        <section className="lg:col-span-5 flex flex-col justify-between p-6 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
          <div className="space-y-5">
            <div className="flex flex-col items-center text-center py-6">
              <div
                className={`w-28 h-28 rounded-full border flex items-center justify-center transition-all duration-200 ${
                  status === 'live'
                    ? aiSpeaking
                      ? 'border-[#0F5C5C] dark:border-[#38B2AC] bg-[#0F5C5C]/10 dark:bg-[#38B2AC]/15 scale-105'
                      : 'border-[#0F5C5C] dark:border-[#38B2AC] bg-[#EFECE6] dark:bg-[#1E2733]'
                    : 'border-[#E4E0D8] dark:border-[#283341] bg-[#F7F6F2] dark:bg-[#0F141A]'
                }`}
              >
                {status === 'connecting' ? (
                  <Loader2 className="w-9 h-9 animate-spin text-[#0F5C5C] dark:text-[#38B2AC]" />
                ) : muted ? (
                  <MicOff className="w-9 h-9 text-[#57534E] dark:text-[#9AA5B4]" />
                ) : (
                  <Mic
                    className={`w-9 h-9 ${
                      status === 'live' ? 'text-[#0F5C5C] dark:text-[#38B2AC]' : 'text-[#57534E] dark:text-[#9AA5B4]'
                    }`}
                  />
                )}
              </div>
              <p className="text-sm font-semibold mt-4">
                {status === 'idle' && 'Ready to talk'}
                {status === 'connecting' && 'Connecting microphone and voice tutor…'}
                {status === 'live' && (aiSpeaking ? 'Lumina is speaking (speak anytime to interrupt)' : muted ? 'Microphone muted' : 'Listening…')}
                {status === 'error' && 'Session paused'}
              </p>
              <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1">
                Voice: {voice} · Level: {level}
              </p>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                  Tutor Voice
                </label>
                <select
                  value={voice}
                  disabled={status === 'live' || status === 'connecting'}
                  onChange={(e) => setVoice(e.target.value as typeof voice)}
                  className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none disabled:opacity-60"
                >
                  <option value="Zephyr">Zephyr (Calm)</option>
                  <option value="Kore">Kore (Clear)</option>
                  <option value="Puck">Puck (Warm)</option>
                  <option value="Charon">Charon (Deep)</option>
                  <option value="Fenrir">Fenrir (Brisk)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                  Knowledge Level
                </label>
                <select
                  value={level}
                  disabled={status === 'live' || status === 'connecting'}
                  onChange={(e) => setLevel(e.target.value as typeof level)}
                  className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none disabled:opacity-60"
                >
                  <option value="foundational">Foundational</option>
                  <option value="undergraduate">Undergraduate</option>
                  <option value="graduate">Graduate</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                Study Document Context (Optional)
              </label>
              <select
                value={documentId}
                disabled={status === 'live' || status === 'connecting'}
                onChange={(e) => setDocumentId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none disabled:opacity-60"
              >
                <option value="">General academic tutoring</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1 tabular-nums">
                <span>Speaking Speed</span>
                <span>{speakingRate.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={0.75}
                max={2}
                step={0.25}
                value={speakingRate}
                onChange={(e) => setSpeakingRate(Number(e.target.value))}
                className="w-full accent-[#0F5C5C] dark:accent-[#38B2AC]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-6 mt-6 border-t border-[#E4E0D8] dark:border-[#283341]">
            {status !== 'live' && status !== 'connecting' ? (
              <button
                type="button"
                onClick={startLiveSession}
                className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium"
              >
                <PhoneCall className="w-4 h-4" />
                Start Voice Session
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-sm font-medium"
                >
                  {muted ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                  {muted ? 'Unmute' : 'Mute'}
                </button>
                {aiSpeaking && (
                  <button
                    type="button"
                    onClick={stopAllPlayback}
                    className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-sm font-medium"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Interrupt
                  </button>
                )}
                <button
                  type="button"
                  onClick={cleanupSession}
                  className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium"
                >
                  <PhoneOff className="w-4 h-4" />
                  End
                </button>
              </>
            )}
          </div>
        </section>

        {/* Live Transcript */}
        <section className="lg:col-span-7 flex flex-col rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] overflow-hidden min-h-[420px] max-h-[calc(100vh-11rem)]">
          <div className="px-5 py-3.5 border-b border-[#E4E0D8] dark:border-[#283341] flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Conversation Transcript</h2>
            <button
              type="button"
              disabled={transcript.length === 0 || saving}
              onClick={saveTranscript}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-xs font-medium hover:bg-[#EFECE6] dark:hover:bg-[#1E2733] disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Save to Tutor History
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {transcript.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 text-[#57534E] dark:text-[#9AA5B4]">
                <Volume2 className="w-6 h-6 mb-2 opacity-60" />
                <p className="text-sm font-medium text-[#1C1917] dark:text-[#ECEFF4]">No transcript lines yet</p>
                <p className="text-xs mt-1 max-w-xs">
                  Start a live voice session and your spoken questions and tutor replies will appear here automatically.
                </p>
              </div>
            ) : (
              transcript.map((line) => (
                <div
                  key={line.id}
                  className="pb-4 border-b border-[#E4E0D8]/70 dark:border-[#283341]/70 last:border-b-0 last:pb-0"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-semibold text-[#0F5C5C] dark:text-[#38B2AC]">
                      {line.role === 'user' ? 'You' : 'Lumina Tutor'}
                    </span>
                    <button
                      type="button"
                      onClick={() => replayLineTts(line)}
                      className="inline-flex items-center gap-1 text-xs text-[#57534E] dark:text-[#9AA5B4] hover:text-[#1C1917] dark:hover:text-white"
                    >
                      {playingLineId === line.id ? (
                        <>
                          <Square className="w-3 h-3" /> Stop
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3 h-3" /> Replay
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-sm leading-relaxed">{line.text}</p>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
