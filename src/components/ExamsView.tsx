import React, { useCallback, useEffect, useState } from 'react';
import {
  ClipboardCheck,
  Plus,
  ArrowLeft,
  CheckCircle2,
  XCircle,
  Loader2,
  Trash2,
  MessageSquare,
} from 'lucide-react';
import { apiRequest, formatDateShort } from '../lib/api.ts';
import type { DocumentSummary, ExamDetail, ExamSummary } from '../lib/types.ts';
import { useToast } from './Toast.tsx';

interface ExamsViewProps {
  initialDocumentId: string | null;
  onConsumeInitialDocument: () => void;
  onAskTutor: () => void;
}

export function ExamsView({ initialDocumentId, onConsumeInitialDocument, onAskTutor }: ExamsViewProps) {
  const { notify } = useToast();
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const [showBuilder, setShowBuilder] = useState(false);
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [documentId, setDocumentId] = useState('');
  const [topicFocus, setTopicFocus] = useState('');
  const [difficulty, setDifficulty] = useState<'foundational' | 'intermediate' | 'advanced'>('intermediate');
  const [mcqCount, setMcqCount] = useState(5);
  const [theoryCount, setTheoryCount] = useState(2);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(0);
  const [generating, setGenerating] = useState(false);

  const [activeExam, setActiveExam] = useState<ExamDetail | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [eRes, dRes] = await Promise.all([
        apiRequest<{ exams: ExamSummary[] }>('/api/exams'),
        apiRequest<{ documents: DocumentSummary[] }>('/api/documents'),
      ]);
      setExams(eRes.exams);
      setDocs(dRes.documents);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load examinations.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (initialDocumentId) {
      setDocumentId(initialDocumentId);
      const found = docs.find((d) => d.id === initialDocumentId);
      if (found) {
        setTitle(`${found.title.slice(0, 50)} Assessment`);
        setSubject(found.subject);
      }
      setShowBuilder(true);
      onConsumeInitialDocument();
    }
  }, [initialDocumentId, docs, onConsumeInitialDocument]);

  const openExam = async (id: string) => {
    try {
      const res = await apiRequest<{ exam: ExamDetail }>(`/api/exams/${id}`);
      setActiveExam(res.exam);
      const seedAnswers: Record<string, string> = {};
      for (const q of res.exam.questions) seedAnswers[q.id] = q.userAnswer || '';
      setAnswers(seedAnswers);
      setRemainingSeconds(
        res.exam.status === 'in_progress' && res.exam.timeLimitMinutes > 0
          ? res.exam.timeLimitMinutes * 60
          : null
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not open examination.', 'error');
    }
  };

  useEffect(() => {
    if (remainingSeconds === null || !activeExam || activeExam.status === 'graded') return;
    if (remainingSeconds <= 0) return;
    const t = window.setInterval(() => {
      setRemainingSeconds((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [remainingSeconds, activeExam]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (generating) return;
    setGenerating(true);
    try {
      const res = await apiRequest<{ examId: string }>('/api/exams/generate', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          subject: subject.trim() || 'General',
          documentId: documentId || null,
          topicFocus: topicFocus.trim(),
          difficulty,
          mcqCount,
          theoryCount,
          timeLimitMinutes,
        }),
      });
      setShowBuilder(false);
      setTitle('');
      setTopicFocus('');
      await loadAll();
      await openExam(res.examId);
      notify('Examination ready.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not generate examination.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSubmit = async () => {
    if (!activeExam || submitting || activeExam.status === 'graded') return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/exams/${activeExam.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers }),
      });
      await openExam(activeExam.id);
      await loadAll();
      notify('Examination graded.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Grading failed. Please try again.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/exams/${id}`, { method: 'DELETE' });
      if (activeExam?.id === id) setActiveExam(null);
      await loadAll();
      notify('Examination deleted.', 'success');
    } catch {
      notify('Could not delete exam.', 'error');
    }
  };

  if (activeExam) {
    const isGraded = activeExam.status === 'graded';
    const formatTimer = (sec: number) => {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    };

    return (
      <div className="space-y-6 max-w-4xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setActiveExam(null)}
            className="inline-flex items-center gap-1.5 text-sm text-[#57534E] dark:text-[#9AA5B4] hover:text-[#1C1917] dark:hover:text-white"
          >
            <ArrowLeft className="w-4 h-4" />
            All examinations
          </button>
          <div className="flex items-center gap-3">
            {remainingSeconds !== null && !isGraded && (
              <span className="font-mono text-sm tabular-nums px-3 py-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
                {formatTimer(remainingSeconds)}
              </span>
            )}
            <button
              type="button"
              aria-label="Delete exam"
              onClick={() => handleDelete(activeExam.id)}
              className="p-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-[#57534E] hover:text-red-600"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="border-b border-[#E4E0D8] dark:border-[#283341] pb-5">
          <h1 className="font-display text-2xl sm:text-3xl font-medium tracking-tight">{activeExam.title}</h1>
          <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1.5 tabular-nums capitalize">
            {activeExam.subject} · {activeExam.difficulty} · {activeExam.questions.length} questions ·{' '}
            {activeExam.totalPoints} points
          </p>
        </div>

        {isGraded && (
          <section className="p-6 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">Final Score</p>
                <p className="font-display text-4xl font-medium tabular-nums mt-0.5">
                  {activeExam.percentage}%{' '}
                  <span className="text-base font-sans text-[#57534E] dark:text-[#9AA5B4]">
                    ({activeExam.earnedPoints} / {activeExam.totalPoints} pts)
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={onAskTutor}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Review Weak Areas with AI Tutor
              </button>
            </div>
            {activeExam.summaryFeedback && (
              <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] leading-relaxed">
                {activeExam.summaryFeedback}
              </p>
            )}
            {activeExam.weakTopics.length > 0 && (
              <p className="text-xs text-[#B45309] dark:text-[#F59E0B] font-medium">
                Focus areas to revisit: {activeExam.weakTopics.join(' · ')}
              </p>
            )}
          </section>
        )}

        <div className="space-y-4">
          {activeExam.questions.map((q) => (
            <article
              key={q.id}
              className="p-5 sm:p-6 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-4"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-xs text-[#57534E] dark:text-[#9AA5B4] tabular-nums">
                  Question {q.orderIndex} · {q.questionType === 'mcq' ? 'Multiple choice' : 'Theory'} · {q.topic}
                  {q.sourcePage ? ` · p. ${q.sourcePage}` : ''}
                </span>
                <span className="text-xs font-mono tabular-nums text-[#57534E] dark:text-[#9AA5B4]">
                  {isGraded ? `${q.earnedPoints} / ${q.maxPoints} pts` : `${q.maxPoints} pt${q.maxPoints === 1 ? '' : 's'}`}
                </span>
              </div>

              <p className="text-base font-medium leading-snug">{q.prompt}</p>

              {q.questionType === 'mcq' ? (
                <div className="space-y-2">
                  {q.options.map((opt) => {
                    const selected = (answers[q.id] || '') === opt;
                    const isAnswer = isGraded && q.correctAnswer === opt;
                    const wrongPick = isGraded && selected && !q.isCorrect;
                    return (
                      <label
                        key={opt}
                        className={`flex items-center gap-3 p-3 rounded-lg border text-sm transition-colors ${
                          isGraded ? 'cursor-default' : 'cursor-pointer'
                        } ${
                          isAnswer
                            ? 'border-[#0F5C5C] dark:border-[#38B2AC] bg-[#0F5C5C]/5 dark:bg-[#38B2AC]/10'
                            : wrongPick
                            ? 'border-red-400 dark:border-red-800 bg-red-50/70 dark:bg-red-950/30'
                            : selected
                            ? 'border-[#0F5C5C] dark:border-[#38B2AC] bg-[#EFECE6]/50 dark:bg-[#1E2733]'
                            : 'border-[#E4E0D8] dark:border-[#283341] hover:bg-[#F7F6F2] dark:hover:bg-[#1E2733]/50'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`q-${q.id}`}
                          disabled={isGraded}
                          checked={selected}
                          onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                          className="accent-[#0F5C5C] dark:accent-[#38B2AC]"
                        />
                        <span className="flex-1">{opt}</span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <textarea
                  rows={4}
                  disabled={isGraded}
                  value={answers[q.id] || ''}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Write your clear, structured response here…"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none disabled:opacity-80"
                />
              )}

              {isGraded && (
                <div className="pt-3 border-t border-[#E4E0D8] dark:border-[#283341] space-y-1.5 text-sm">
                  <div className="flex items-center gap-1.5 font-medium">
                    {q.isCorrect ? (
                      <CheckCircle2 className="w-4 h-4 text-[#0F5C5C] dark:text-[#38B2AC]" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-600 dark:text-red-400" />
                    )}
                    <span>{q.isCorrect ? 'Correct / Proficient' : 'Needs Review'}</span>
                  </div>
                  <p className="text-[#57534E] dark:text-[#9AA5B4] leading-relaxed">{q.feedback}</p>
                  {q.questionType === 'theory' && q.correctAnswer && (
                    <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] pt-1">
                      <strong>Model answer:</strong> {q.correctAnswer}
                    </p>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>

        {!isGraded && (
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium disabled:opacity-60"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {submitting ? 'Grading answers…' : 'Submit for Grading'}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Quizzes & Exams</h1>
          <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1">
            Generate multiple-choice and theory assessments with instant rubric grading and weak-topic tracking.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowBuilder(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          New Examination
        </button>
      </div>

      {showBuilder && (
        <form
          onSubmit={handleGenerate}
          className="p-6 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-4 max-w-3xl"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-medium">Configure Examination</h2>
            <button
              type="button"
              onClick={() => setShowBuilder(false)}
              className="text-xs text-[#57534E] dark:text-[#9AA5B4]"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Midterm Review: Linear Algebra"
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">Subject</label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Mathematics"
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                Source Document (Optional)
              </label>
              <select
                value={documentId}
                onChange={(e) => setDocumentId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
              >
                <option value="">Generate from topic below</option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                Topic Focus (Optional)
              </label>
              <input
                type="text"
                value={topicFocus}
                onChange={(e) => setTopicFocus(e.target.value)}
                placeholder="Eigenvalues, orthogonality, SVD"
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">MCQ Count</label>
              <input
                type="number"
                min={0}
                max={15}
                value={mcqCount}
                onChange={(e) => setMcqCount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">Theory Count</label>
              <input
                type="number"
                min={0}
                max={8}
                value={theoryCount}
                onChange={(e) => setTheoryCount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">Difficulty</label>
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
              >
                <option value="foundational">Foundational</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">Timer (mins)</label>
              <input
                type="number"
                min={0}
                max={180}
                value={timeLimitMinutes}
                onChange={(e) => setTimeLimitMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] tabular-nums"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={generating}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium disabled:opacity-60"
          >
            {generating && <Loader2 className="w-4 h-4 animate-spin" />}
            {generating ? 'Generating questions…' : 'Generate Examination'}
          </button>
        </form>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-20 rounded-xl bg-[#EFECE6] dark:bg-[#1E2733] animate-pulse" />
          ))}
        </div>
      ) : exams.length === 0 ? (
        <div className="p-10 text-center rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
          <ClipboardCheck className="w-6 h-6 mx-auto text-[#0F5C5C] dark:text-[#38B2AC] mb-3" />
          <h2 className="font-display text-2xl font-medium">No examinations yet</h2>
          <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1.5 max-w-md mx-auto">
            Create a practice quiz from a topic or uploaded document to benchmark mastery and pinpoint weak areas.
          </p>
          <button
            type="button"
            onClick={() => setShowBuilder(true)}
            className="mt-5 px-4 py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-sm font-medium"
          >
            Create First Examination
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E4E0D8] dark:border-[#283341] text-left text-xs text-[#57534E] dark:text-[#9AA5B4]">
                <th className="py-3 px-4 font-medium">Examination</th>
                <th className="py-3 px-4 font-medium">Subject</th>
                <th className="py-3 px-4 font-medium">Questions</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E0D8] dark:divide-[#283341]">
              {exams.map((ex) => (
                <tr
                  key={ex.id}
                  onClick={() => openExam(ex.id)}
                  className="hover:bg-[#F7F6F2] dark:hover:bg-[#1E2733]/60 cursor-pointer"
                >
                  <td className="py-3.5 px-4">
                    <div className="font-medium">{ex.title}</div>
                    <div className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-0.5 tabular-nums">
                      {formatDateShort(ex.createdAt)}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-[#57534E] dark:text-[#9AA5B4]">{ex.subject}</td>
                  <td className="py-3.5 px-4 font-mono tabular-nums">{ex.questionCount}</td>
                  <td className="py-3.5 px-4">
                    {ex.status === 'graded' ? 'Graded' : 'In progress'}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium">
                    {ex.status === 'graded' ? `${ex.percentage}%` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
