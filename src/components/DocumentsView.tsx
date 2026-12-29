import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Upload,
  FileText,
  Trash2,
  RefreshCw,
  MessageSquare,
  Layers,
  ClipboardCheck,
  Search,
  Send,
  BookOpen,
  AlertCircle,
  Loader2,
  ArrowLeft,
} from 'lucide-react';
import { apiRequest, formatDateShort } from '../lib/api.ts';
import { ASSETS } from '../lib/assets.ts';
import type { DocumentDetail, DocumentSummary } from '../lib/types.ts';
import { MarkdownContent } from './MarkdownContent.tsx';
import { useToast } from './Toast.tsx';

interface DocumentsViewProps {
  onOpenTutorWithDoc: (docId: string) => void;
  onGenerateCardsFromDoc: (docId: string) => void;
  onGenerateExamFromDoc: (docId: string) => void;
}

type DocTab = 'summary' | 'simplified' | 'chapters' | 'concepts' | 'ask' | 'pages';

export function DocumentsView({
  onOpenTutorWithDoc,
  onGenerateCardsFromDoc,
  onGenerateExamFromDoc,
}: DocumentsViewProps) {
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadSubject, setUploadSubject] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [activeTab, setActiveTab] = useState<DocTab>('summary');
  const [reanalyzing, setReanalyzing] = useState(false);
  const [conceptFilter, setConceptFilter] = useState<'all' | 'definition' | 'formula' | 'concept'>('all');

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [qaHistory, setQaHistory] = useState<{ q: string; a: string; pages: number[] }[]>([]);

  const loadDocs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ documents: DocumentSummary[] }>('/api/documents');
      setDocs(res.documents);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load documents.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  const openDocument = useCallback(
    async (id: string) => {
      setSelectedId(id);
      setLoadingDetail(true);
      setActiveTab('summary');
      setQaHistory([]);
      try {
        const res = await apiRequest<{ document: DocumentDetail }>(`/api/documents/${id}`);
        setDetail(res.document);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not open document.', 'error');
        setSelectedId(null);
      } finally {
        setLoadingDetail(false);
      }
    },
    [notify]
  );

  const handleUploadFile = async (file: File) => {
    if (uploading) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      if (uploadTitle.trim()) form.append('title', uploadTitle.trim());
      if (uploadSubject.trim()) form.append('subject', uploadSubject.trim());

      const res = await apiRequest<{ documentId: string; status: string; warning?: string; error?: string }>(
        '/api/documents/upload',
        { method: 'POST', body: form }
      );
      setUploadTitle('');
      setUploadSubject('');
      await loadDocs();
      if (res.status === 'ready') {
        notify('Document uploaded and analyzed.', 'success');
      } else {
        notify(res.warning || res.error || 'Document saved with analysis notice.', 'info');
      }
      openDocument(res.documentId);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleReanalyze = async () => {
    if (!detail || reanalyzing) return;
    setReanalyzing(true);
    try {
      await apiRequest(`/api/documents/${detail.id}/reanalyze`, { method: 'POST' });
      notify('Document analysis updated.', 'success');
      await openDocument(detail.id);
      await loadDocs();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not re-analyze document.', 'error');
    } finally {
      setReanalyzing(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/documents/${id}`, { method: 'DELETE' });
      notify('Document removed.', 'success');
      if (selectedId === id) {
        setSelectedId(null);
        setDetail(null);
      }
      await loadDocs();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete document.', 'error');
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !question.trim() || asking) return;
    const q = question.trim();
    setAsking(true);
    try {
      const res = await apiRequest<{ answer: string; citedPages: number[] }>(`/api/documents/${detail.id}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question: q }),
      });
      setQaHistory((prev) => [...prev, { q, a: res.answer, pages: res.citedPages }]);
      setQuestion('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not answer question.', 'error');
    } finally {
      setAsking(false);
    }
  };

  const filteredDocs = docs.filter((d) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return d.title.toLowerCase().includes(q) || d.subject.toLowerCase().includes(q);
  });

  if (selectedId) {
    const filteredConcepts = (detail?.concepts || []).filter(
      (c) => conceptFilter === 'all' || c.kind === conceptFilter
    );

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              setDetail(null);
            }}
            className="inline-flex items-center gap-1.5 text-sm text-[#57534E] dark:text-[#9AA5B4] hover:text-[#1C1917] dark:hover:text-white"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to library
          </button>

          {detail && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenTutorWithDoc(detail.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Ask AI Tutor
              </button>
              <button
                type="button"
                onClick={() => onGenerateCardsFromDoc(detail.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733] whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5" />
                Create Flashcards
              </button>
              <button
                type="button"
                onClick={() => onGenerateExamFromDoc(detail.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733] whitespace-nowrap"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                Generate Exam
              </button>
              <button
                type="button"
                onClick={handleReanalyze}
                disabled={reanalyzing}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E4E0D8] dark:border-[#283341] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733] disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reanalyzing ? 'animate-spin' : ''}`} />
                Re-analyze
              </button>
              <button
                type="button"
                onClick={() => handleDelete(detail.id)}
                aria-label="Delete document"
                className="p-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-[#57534E] hover:text-red-600 dark:text-[#9AA5B4] dark:hover:text-red-400"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {loadingDetail || !detail ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-8 w-1/2 rounded bg-[#EFECE6] dark:bg-[#1E2733]" />
            <div className="h-4 w-1/3 rounded bg-[#EFECE6] dark:bg-[#1E2733]" />
            <div className="h-64 w-full rounded-xl bg-[#EFECE6] dark:bg-[#1E2733]" />
          </div>
        ) : (
          <>
            <div className="border-b border-[#E4E0D8] dark:border-[#283341] pb-5">
              <h1 className="font-display text-2xl sm:text-3xl font-medium tracking-tight">{detail.title}</h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#9AA5B4] mt-2 tabular-nums">
                <span>{detail.subject}</span>
                <span aria-hidden="true">·</span>
                <span>{detail.pageCount} {detail.pageCount === 1 ? 'page' : 'pages'}</span>
                <span aria-hidden="true">·</span>
                <span>{detail.wordCount.toLocaleString()} words</span>
                <span aria-hidden="true">·</span>
                <span>Uploaded {formatDateShort(detail.createdAt)}</span>
                {detail.fileUrl && (
                  <>
                    <span aria-hidden="true">·</span>
                    <a
                      href={detail.fileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#0F5C5C] dark:text-[#38B2AC] hover:underline"
                    >
                      Open original file
                    </a>
                  </>
                )}
              </div>

              {detail.status === 'error' && detail.errorMessage && (
                <div className="mt-4 flex items-start gap-2.5 p-3.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-sm text-amber-900 dark:text-amber-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{detail.errorMessage}</span>
                </div>
              )}
            </div>

            {/* Clean segmented tabs */}
            <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-[#E4E0D8] dark:border-[#283341]">
              {(
                [
                  ['summary', 'Summary'],
                  ['simplified', 'Simplified'],
                  ['chapters', `Chapters (${detail.chapters.length})`],
                  ['concepts', `Definitions & Formulas (${detail.concepts.length})`],
                  ['ask', 'Ask with Citations'],
                  ['pages', `Source Pages (${detail.pages.length})`],
                ] as [DocTab, string][]
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setActiveTab(tabId)}
                  className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === tabId
                      ? 'bg-[#EFECE6] dark:bg-[#1E2733] text-[#1C1917] dark:text-[#ECEFF4]'
                      : 'text-[#57534E] dark:text-[#9AA5B4] hover:text-[#1C1917] dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] rounded-xl p-6">
              {activeTab === 'summary' && (
                <div>
                  <h2 className="font-display text-xl font-medium mb-3">Comprehensive Summary</h2>
                  {detail.summary ? (
                    <MarkdownContent content={detail.summary} />
                  ) : (
                    <p className="text-sm text-[#57534E] dark:text-[#9AA5B4]">
                      No summary available yet. Try clicking Re-analyze above.
                    </p>
                  )}
                </div>
              )}

              {activeTab === 'simplified' && (
                <div>
                  <h2 className="font-display text-xl font-medium mb-3">Simplified Explanation</h2>
                  {detail.simplifiedExplanation ? (
                    <MarkdownContent content={detail.simplifiedExplanation} />
                  ) : (
                    <p className="text-sm text-[#57534E] dark:text-[#9AA5B4]">
                      No simplified guide available yet. Try clicking Re-analyze above.
                    </p>
                  )}
                </div>
              )}

              {activeTab === 'chapters' && (
                <div className="space-y-6">
                  {detail.chapters.length === 0 ? (
                    <p className="text-sm text-[#57534E] dark:text-[#9AA5B4]">No chapters extracted yet.</p>
                  ) : (
                    detail.chapters.map((ch) => (
                      <div
                        key={ch.id}
                        className="pb-6 border-b border-[#E4E0D8] dark:border-[#283341] last:border-b-0 last:pb-0"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
                          <h3 className="text-base font-semibold">
                            {ch.orderIndex}. {ch.title}
                          </h3>
                          <span className="text-xs font-mono tabular-nums text-[#57534E] dark:text-[#9AA5B4]">
                            p. {ch.pageStart}
                            {ch.pageEnd > ch.pageStart ? `–${ch.pageEnd}` : ''}
                          </span>
                        </div>
                        <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] leading-relaxed mb-2.5">
                          {ch.summary}
                        </p>
                        {ch.keyTopics.length > 0 && (
                          <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">
                            Topics: {ch.keyTopics.join(' · ')}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === 'concepts' && (
                <div>
                  <div className="flex items-center gap-1 p-1 bg-[#EFECE6] dark:bg-[#1E2733] rounded-lg w-fit mb-5">
                    {(['all', 'definition', 'formula', 'concept'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setConceptFilter(k)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                          conceptFilter === k
                            ? 'bg-white dark:bg-[#161D26] text-[#1C1917] dark:text-[#ECEFF4] shadow-sm'
                            : 'text-[#57534E] dark:text-[#9AA5B4]'
                        }`}
                      >
                        {k === 'all' ? 'All' : `${k}s`}
                      </button>
                    ))}
                  </div>
                  {filteredConcepts.length === 0 ? (
                    <p className="text-sm text-[#57534E] dark:text-[#9AA5B4]">No items in this category.</p>
                  ) : (
                    <div className="divide-y divide-[#E4E0D8] dark:divide-[#283341]">
                      {filteredConcepts.map((c) => (
                        <div key={c.id} className="py-4 first:pt-0 last:pb-0">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h3 className="text-sm font-semibold">{c.term}</h3>
                            <span className="text-xs text-[#57534E] dark:text-[#9AA5B4] tabular-nums">
                              {c.kind.charAt(0).toUpperCase() + c.kind.slice(1)} · p. {c.pageNumber}
                            </span>
                          </div>
                          {c.formula && (
                            <pre className="mt-2 px-3.5 py-2.5 rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] font-mono text-sm overflow-x-auto">
                              {c.formula}
                            </pre>
                          )}
                          <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] leading-relaxed mt-1.5">
                            {c.explanation}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'ask' && (
                <div className="space-y-5">
                  <p className="text-sm text-[#57534E] dark:text-[#9AA5B4]">
                    Ask any question about this document. Answers cite the exact source page numbers extracted from your file.
                  </p>
                  <form onSubmit={handleAsk} className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      placeholder="e.g. Where does the author derive the main theorem?"
                      className="flex-1 px-3.5 py-2.5 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none focus:border-[#0F5C5C] dark:focus:border-[#38B2AC]"
                    />
                    <button
                      type="submit"
                      disabled={asking || !question.trim()}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium disabled:opacity-50 whitespace-nowrap"
                    >
                      {asking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      Ask
                    </button>
                  </form>

                  {qaHistory.length > 0 && (
                    <div className="space-y-5 pt-2">
                      {qaHistory.map((item, idx) => (
                        <div
                          key={idx}
                          className="pb-5 border-b border-[#E4E0D8] dark:border-[#283341] last:border-b-0 last:pb-0"
                        >
                          <p className="text-sm font-semibold mb-2">{item.q}</p>
                          <MarkdownContent content={item.a} />
                          {item.pages.length > 0 && (
                            <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-2 font-mono tabular-nums">
                              Referenced pages: {item.pages.map((p) => `p. ${p}`).join(' · ')}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'pages' && (
                <div className="space-y-6 max-h-[65vh] overflow-y-auto pr-2">
                  {detail.pages.map((p) => (
                    <div
                      key={p.pageNumber}
                      className="pb-6 border-b border-[#E4E0D8] dark:border-[#283341] last:border-b-0 last:pb-0"
                    >
                      <div className="text-xs font-mono tabular-nums text-[#0F5C5C] dark:text-[#38B2AC] mb-2">
                        Page {p.pageNumber}
                      </div>
                      <p className="text-sm text-[#1C1917] dark:text-[#ECEFF4] whitespace-pre-wrap leading-relaxed">
                        {p.content || '(No selectable text extracted on this page.)'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Documents</h1>
          <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1">
            Upload lecture PDFs or notes to extract chapters, summaries, definitions, and page-cited references.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-[#57534E] dark:text-[#9AA5B4] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search library…"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none"
          />
        </div>
      </div>

      {/* Upload Dropzone */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          const f = e.dataTransfer.files?.[0];
          if (f) handleUploadFile(f);
        }}
        className={`rounded-xl border border-dashed p-6 sm:p-8 transition-colors ${
          dragActive
            ? 'border-[#0F5C5C] dark:border-[#38B2AC] bg-[#0F5C5C]/5 dark:bg-[#38B2AC]/10'
            : 'border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-lg bg-[#EFECE6] dark:bg-[#1E2733] flex items-center justify-center shrink-0">
              {uploading ? (
                <Loader2 className="w-5 h-5 animate-spin text-[#0F5C5C] dark:text-[#38B2AC]" />
              ) : (
                <Upload className="w-5 h-5 text-[#0F5C5C] dark:text-[#38B2AC]" />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold">
                {uploading ? 'Extracting pages and analyzing document…' : 'Upload a lecture PDF or study note'}
              </h2>
              <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1">
                Supports PDF, Markdown, TXT, and CSV up to 25 MB. Long documents are indexed page by page.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <input
              type="text"
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="Optional title"
              className="px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none sm:w-44"
            />
            <input
              type="text"
              value={uploadSubject}
              onChange={(e) => setUploadSubject(e.target.value)}
              placeholder="Subject (auto if blank)"
              className="px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none sm:w-44"
            />
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.txt,.md,.markdown,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUploadFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium whitespace-nowrap disabled:opacity-60"
            >
              {uploading ? 'Analyzing…' : 'Choose File'}
            </button>
          </div>
        </div>
      </section>

      {/* Library */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 rounded-xl bg-[#EFECE6] dark:bg-[#1E2733] animate-pulse" />
          ))}
        </div>
      ) : filteredDocs.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-12 rounded-xl overflow-hidden border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
          <div className="md:col-span-5 bg-[#EFECE6] dark:bg-[#1E2733]">
            <img
              src={ASSETS.documentsDesk}
              alt="Neatly stacked academic manuscripts and fountain pen"
              referrerPolicy="no-referrer"
              className="w-full h-56 md:h-full object-cover"
            />
          </div>
          <div className="md:col-span-7 p-8 flex flex-col justify-center">
            <BookOpen className="w-5 h-5 text-[#0F5C5C] dark:text-[#38B2AC] mb-3" />
            <h3 className="font-display text-2xl font-medium">
              {search ? 'No matching documents' : 'Your study library is empty'}
            </h3>
            <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-2 max-w-md leading-relaxed">
              {search
                ? 'Try clearing your search query or upload a new lecture document.'
                : 'Upload your first syllabus, paper, or set of lecture notes. Lumina will map out chapters, extract formulas, and ground your AI tutor in exact pages.'}
            </p>
            {!search && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 w-fit px-4 py-2 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium"
              >
                Upload First Document
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredDocs.map((d) => (
            <article
              key={d.id}
              onClick={() => openDocument(d.id)}
              className="group flex flex-col justify-between p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] hover:border-[#0F5C5C]/50 dark:hover:border-[#38B2AC]/50 transition-colors cursor-pointer"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <FileText className="w-4 h-4 text-[#0F5C5C] dark:text-[#38B2AC] shrink-0 mt-1" />
                  <button
                    type="button"
                    aria-label="Delete document"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(d.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 text-[#57534E] hover:text-red-600 dark:text-[#9AA5B4] dark:hover:text-red-400 transition-opacity"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <h3 className="text-base font-semibold mt-3 line-clamp-2">{d.title}</h3>
                <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1 tabular-nums">
                  {d.subject} · {d.pageCount} {d.pageCount === 1 ? 'page' : 'pages'} · {d.chapterCount} ch
                </p>
                {d.summaryPreview && (
                  <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-3 line-clamp-3 leading-relaxed">
                    {d.summaryPreview}
                  </p>
                )}
              </div>
              <div className="flex items-center justify-between pt-4 mt-4 border-t border-[#E4E0D8] dark:border-[#283341] text-xs text-[#57534E] dark:text-[#9AA5B4]">
                <span>{formatDateShort(d.createdAt)}</span>
                <span className="font-medium text-[#0F5C5C] dark:text-[#38B2AC]">
                  {d.status === 'ready' ? 'Open analysis' : d.status === 'error' ? 'Review notice' : 'Analyzing'}
                </span>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
