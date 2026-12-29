import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { Play, Pause, RotateCcw, ArrowRight, Calendar } from 'lucide-react';
import { apiRequest, formatDateTime, safeHref } from '../lib/api.ts';
import type { AppView, DashboardSummary, User } from '../lib/types.ts';
import { useToast } from './Toast.tsx';

interface DashboardViewProps {
  user: User;
  isDark: boolean;
  onNavigate: (view: AppView) => void;
}

export function DashboardView({ user, isDark, onNavigate }: DashboardViewProps) {
  const { notify } = useToast();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);

  // Live focus study timer
  const [timerRunning, setTimerRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const elapsedRef = useRef(0);

  const loadSummary = useCallback(async () => {
    try {
      const res = await apiRequest<DashboardSummary>('/api/dashboard/summary');
      setData(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load dashboard.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    elapsedRef.current = elapsedSec;
  }, [elapsedSec]);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const handleSaveTimer = async () => {
    if (elapsedRef.current < 10) {
      notify('Study at least 10 seconds to log a session.', 'info');
      return;
    }
    const sec = elapsedRef.current;
    setTimerRunning(false);
    setElapsedSec(0);
    try {
      await apiRequest('/api/dashboard/study-time', {
        method: 'POST',
        body: JSON.stringify({ module: 'dashboard', subject: user.major || 'General', durationSeconds: sec }),
      });
      notify(`Logged ${Math.max(1, Math.round(sec / 60))} minute(s) of study time.`, 'success');
      loadSummary();
    } catch {
      notify('Could not save study time.', 'error');
    }
  };

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const axisColor = isDark ? '#9AA5B4' : '#57534E';
  const gridColor = isDark ? '#283341' : '#E4E0D8';
  const accentColor = isDark ? '#38B2AC' : '#0F5C5C';

  return (
    <div className="space-y-8">
      {/* Greeting + Live Focus Timer */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E0D8] dark:border-[#283341] pb-6">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">
            Welcome back, {user.displayName.split(' ')[0]}
          </h1>
          <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1">
            {[user.major, user.university, user.studyYear].filter(Boolean).join(' · ') ||
              'Track your real study progress, streaks, and next academic steps.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
          <span className="font-mono text-sm font-medium tabular-nums min-w-[54px]">
            {formatTimer(elapsedSec)}
          </span>
          <button
            type="button"
            onClick={() => setTimerRunning((r) => !r)}
            aria-label={timerRunning ? 'Pause study timer' : 'Start study timer'}
            className="w-8 h-8 rounded-lg bg-[#EFECE6] dark:bg-[#1E2733] flex items-center justify-center hover:opacity-80"
          >
            {timerRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          {elapsedSec > 0 && (
            <>
              <button
                type="button"
                onClick={handleSaveTimer}
                className="px-2.5 py-1.5 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium whitespace-nowrap"
              >
                Log Time
              </button>
              <button
                type="button"
                onClick={() => {
                  setTimerRunning(false);
                  setElapsedSec(0);
                }}
                aria-label="Reset timer"
                className="p-1.5 text-[#57534E] dark:text-[#9AA5B4]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* 4 Crisp Metrics Row */}
      {loading || !data ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-[#EFECE6] dark:bg-[#1E2733] animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
              <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">Study Time Today</p>
              <p className="font-mono text-2xl font-medium tabular-nums mt-1.5">
                {data.todayMinutes} min
              </p>
              <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1 tabular-nums">
                {data.documentCount} document{data.documentCount === 1 ? '' : 's'} saved
              </p>
            </div>
            <div className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
              <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">Learning Streak</p>
              <p className="font-mono text-2xl font-medium tabular-nums mt-1.5">
                {data.streakCount} day{data.streakCount === 1 ? '' : 's'}
              </p>
              <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1 tabular-nums">
                Best: {data.longestStreak} day{data.longestStreak === 1 ? '' : 's'}
              </p>
            </div>
            <div className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
              <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">Flashcards Mastered</p>
              <p className="font-mono text-2xl font-medium tabular-nums mt-1.5">
                {data.flashcards.mastered} / {data.flashcards.total}
              </p>
              <p className="text-xs text-[#B45309] dark:text-[#F59E0B] mt-1 tabular-nums">
                {data.flashcards.due} due for review
              </p>
            </div>
            <div className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
              <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">Average Exam Score</p>
              <p className="font-mono text-2xl font-medium tabular-nums mt-1.5">
                {data.exams.averageScore !== null ? `${data.exams.averageScore}%` : '—'}
              </p>
              <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1 tabular-nums">
                {data.exams.completedCount} graded exam{data.exams.completedCount === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
              <h2 className="text-sm font-semibold mb-4">Weekly Study Time (minutes)</h2>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.weeklyStudy}>
                    <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} width={34} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: isDark ? '#1E2733' : '#FFFFFF',
                        borderColor: gridColor,
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="minutes" fill={accentColor} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
              <h2 className="text-sm font-semibold mb-4">Exam Performance Trend (%)</h2>
              {data.exams.trend.length === 0 ? (
                <div className="h-56 flex flex-col items-center justify-center text-center text-sm text-[#57534E] dark:text-[#9AA5B4]">
                  <p>No graded examinations yet.</p>
                  <button
                    type="button"
                    onClick={() => onNavigate('exams')}
                    className="mt-2 text-xs font-medium text-[#0F5C5C] dark:text-[#38B2AC] hover:underline"
                  >
                    Generate your first practice exam
                  </button>
                </div>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.exams.trend}>
                      <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="date" tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                      <YAxis domain={[0, 100]} tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} width={34} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: isDark ? '#1E2733' : '#FFFFFF',
                          borderColor: gridColor,
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                      <Line type="monotone" dataKey="percentage" stroke={accentColor} strokeWidth={2} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>
          </div>

          {/* Recommendations + Upcoming Sessions */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <section className="lg:col-span-7 p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
              <h2 className="text-sm font-semibold mb-4">Recommended Next Steps</h2>
              {data.recommendations.length === 0 ? (
                <p className="text-sm text-[#57534E] dark:text-[#9AA5B4]">
                  You're caught up across documents, due flashcards, and recent assessments.
                </p>
              ) : (
                <div className="divide-y divide-[#E4E0D8] dark:divide-[#283341]">
                  {data.recommendations.map((rec, i) => (
                    <div key={i} className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium">{rec.title}</p>
                        <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-0.5 leading-relaxed">
                          {rec.detail}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate(rec.view)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#0F5C5C] dark:text-[#38B2AC] whitespace-nowrap shrink-0 hover:underline"
                      >
                        {rec.action}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="lg:col-span-5 p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
              <h2 className="text-sm font-semibold mb-4">Upcoming Tutoring Sessions</h2>
              {data.upcomingSessions.length === 0 ? (
                <div className="py-6 text-center text-sm text-[#57534E] dark:text-[#9AA5B4]">
                  <Calendar className="w-5 h-5 mx-auto mb-2 opacity-60" />
                  <p>No upcoming sessions scheduled.</p>
                  <button
                    type="button"
                    onClick={() => onNavigate('marketplace')}
                    className="mt-2 text-xs font-medium text-[#0F5C5C] dark:text-[#38B2AC] hover:underline"
                  >
                    Browse human tutors
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-[#E4E0D8] dark:divide-[#283341]">
                  {data.upcomingSessions.map((s) => {
                    const meetingHref = s.meetingUrl ? safeHref(s.meetingUrl) : null;
                    return (
                      <div key={s.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-sm font-medium">{s.subject}</p>
                          <span className="text-xs capitalize text-[#57534E] dark:text-[#9AA5B4]">
                            {s.status}
                          </span>
                        </div>
                        <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-0.5 tabular-nums">
                          {formatDateTime(s.scheduledStart)} · with {s.withName}
                        </p>
                        {meetingHref && (
                          <a
                            href={meetingHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-block mt-1 text-xs font-medium text-[#0F5C5C] dark:text-[#38B2AC] hover:underline"
                          >
                            Join meeting link
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Subject Performance & Weak Areas */}
          {(data.subjectPerformance.length > 0 || data.weakTopics.length > 0) && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <section className="lg:col-span-8 p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
                <h2 className="text-sm font-semibold mb-3">Subject Performance</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[#E4E0D8] dark:border-[#283341] text-left text-xs text-[#57534E] dark:text-[#9AA5B4]">
                        <th className="py-2 font-medium">Subject</th>
                        <th className="py-2 font-medium text-right">Documents</th>
                        <th className="py-2 font-medium text-right">Cards</th>
                        <th className="py-2 font-medium text-right">Avg Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E0D8]/70 dark:divide-[#283341]/70">
                      {data.subjectPerformance.map((sp) => (
                        <tr key={sp.subject}>
                          <td className="py-2.5 font-medium">{sp.subject}</td>
                          <td className="py-2.5 text-right font-mono tabular-nums">{sp.docCount}</td>
                          <td className="py-2.5 text-right font-mono tabular-nums">{sp.cardCount}</td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {sp.avgScore !== null ? `${sp.avgScore}%` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="lg:col-span-4 p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
                <h2 className="text-sm font-semibold mb-3">Areas Needing Practice</h2>
                {data.weakTopics.length === 0 ? (
                  <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">
                    Weak areas will appear here automatically after graded exams identify missed topics.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#E4E0D8]/70 dark:divide-[#283341]/70 text-sm">
                    {data.weakTopics.map((w) => (
                      <li key={w.topic} className="py-2.5 flex items-center justify-between gap-2">
                        <span>{w.topic}</span>
                        <span className="text-xs font-mono tabular-nums text-[#B45309] dark:text-[#F59E0B]">
                          {w.count}× missed
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
