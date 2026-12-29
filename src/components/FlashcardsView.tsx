import React, { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Shuffle,
  Trash2,
  Edit3,
  ArrowLeft,
  Share2,
  RotateCw,
  Loader2,
  Layers,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';
import { apiRequest, formatDateShort } from '../lib/api.ts';
import type { DocumentSummary, Flashcard, FlashcardDeck } from '../lib/types.ts';
import { useToast } from './Toast.tsx';

interface FlashcardsViewProps {
  initialDocumentId: string | null;
  onConsumeInitialDocument: () => void;
  onShareDeckToCommunity: (deckId: string) => void;
}

export function FlashcardsView({
  initialDocumentId,
  onConsumeInitialDocument,
  onShareDeckToCommunity,
}: FlashcardsViewProps) {
  const { notify } = useToast();
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createMode, setCreateMode] = useState<'generate' | 'manual'>('generate');
  const [newTitle, setNewTitle] = useState('');
  const [newSubject, setNewSubject] = useState('General');
  const [newDesc, setNewDesc] = useState('');
  const [genDocId, setGenDocId] = useState('');
  const [genCount, setGenCount] = useState(10);
  const [genFocus, setGenFocus] = useState('');
  const [creating, setCreating] = useState(false);

  // Active deck view
  const [activeDeck, setActiveDeck] = useState<FlashcardDeck | null>(null);
  const [canEdit, setCanEdit] = useState(true);
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [deckMode, setDeckMode] = useState<'manage' | 'study'>('manage');

  // Card editor state
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');
  const [cardHint, setCardHint] = useState('');
  const [savingCard, setSavingCard] = useState(false);

  // Study session state
  const [dueOnly, setDueOnly] = useState(false);
  const [studyQueue, setStudyQueue] = useState<Flashcard[]>([]);
  const [studyIndex, setStudyIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [ratingBusy, setRatingBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [dRes, docRes] = await Promise.all([
        apiRequest<{ decks: FlashcardDeck[] }>('/api/flashcards/decks'),
        apiRequest<{ documents: DocumentSummary[] }>('/api/documents'),
      ]);
      setDecks(dRes.decks);
      setDocs(docRes.documents);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load flashcards.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (initialDocumentId) {
      setCreateMode('generate');
      setGenDocId(initialDocumentId);
      setShowCreateModal(true);
      onConsumeInitialDocument();
    }
  }, [initialDocumentId, onConsumeInitialDocument]);

  const openDeck = useCallback(
    async (id: string) => {
      try {
        const res = await apiRequest<{ deck: FlashcardDeck; canEdit: boolean; cards: Flashcard[] }>(
          `/api/flashcards/decks/${id}`
        );
        setActiveDeck(res.deck);
        setCanEdit(res.canEdit);
        setCards(res.cards);
        setDeckMode('manage');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not open deck.', 'error');
      }
    },
    [notify]
  );

  const startStudy = (onlyDue: boolean, shuffle = false) => {
    const now = Date.now();
    let pool = onlyDue ? cards.filter((c) => new Date(c.nextReviewAt).getTime() <= now) : [...cards];
    if (shuffle) {
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
    }
    setDueOnly(onlyDue);
    setStudyQueue(pool);
    setStudyIndex(0);
    setFlipped(false);
    setShowHint(false);
    setDeckMode('study');
  };

  const handleRate = useCallback(
    async (rating: 0 | 1 | 2 | 3) => {
      const current = studyQueue[studyIndex];
      if (!current || ratingBusy) return;
      setRatingBusy(true);
      try {
        const res = await apiRequest<{
          card: {
            id: string;
            easeFactor: number;
            intervalDays: number;
            repetitions: number;
            nextReviewAt: string;
            lastRating: number;
            mastered: boolean;
          };
        }>(`/api/flashcards/cards/${current.id}/review`, {
          method: 'POST',
          body: JSON.stringify({ rating }),
        });

        setCards((prev) =>
          prev.map((c) => (c.id === current.id ? { ...c, ...res.card } : c))
        );
        setFlipped(false);
        setShowHint(false);
        setStudyIndex((i) => i + 1);
        loadAll();
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not record review.', 'error');
      } finally {
        setRatingBusy(false);
      }
    },
    [studyQueue, studyIndex, ratingBusy, notify, loadAll]
  );

  // Keyboard shortcuts during study
  useEffect(() => {
    if (deckMode !== 'study' || !activeDeck) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && ['1', '2', '3', '4'].includes(e.key)) {
        handleRate((Number(e.key) - 1) as 0 | 1 | 2 | 3);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deckMode, activeDeck, flipped, handleRate]);

  const handleCreateDeck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      if (createMode === 'generate') {
        if (!genDocId) {
          notify('Please select an uploaded document.', 'error');
          setCreating(false);
          return;
        }
        const res = await apiRequest<{ deck: FlashcardDeck; generatedCount: number }>('/api/flashcards/generate', {
          method: 'POST',
          body: JSON.stringify({
            documentId: genDocId,
            title: newTitle.trim() || undefined,
            count: genCount,
            focus: genFocus.trim(),
          }),
        });
        notify(`Generated ${res.generatedCount} flashcards.`, 'success');
        setShowCreateModal(false);
        setNewTitle('');
        setGenFocus('');
        await loadAll();
        await openDeck(res.deck.id);
      } else {
        const res = await apiRequest<{ deck: FlashcardDeck }>('/api/flashcards/decks', {
          method: 'POST',
          body: JSON.stringify({
            title: newTitle.trim(),
            subject: newSubject.trim() || 'General',
            description: newDesc.trim(),
          }),
        });
        notify('Deck created.', 'success');
        setShowCreateModal(false);
        setNewTitle('');
        setNewDesc('');
        await loadAll();
        await openDeck(res.deck.id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create deck.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDeck || !cardFront.trim() || !cardBack.trim() || savingCard) return;
    setSavingCard(true);
    try {
      if (editingCardId) {
        await apiRequest(`/api/flashcards/cards/${editingCardId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            front: cardFront.trim(),
            back: cardBack.trim(),
            hint: cardHint.trim(),
          }),
        });
        notify('Card updated.', 'success');
      } else {
        await apiRequest(`/api/flashcards/decks/${activeDeck.id}/cards`, {
          method: 'POST',
          body: JSON.stringify({
            front: cardFront.trim(),
            back: cardBack.trim(),
            hint: cardHint.trim(),
          }),
        });
        notify('Card added.', 'success');
      }
      setEditingCardId(null);
      setCardFront('');
      setCardBack('');
      setCardHint('');
      await openDeck(activeDeck.id);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save card.', 'error');
    } finally {
      setSavingCard(false);
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    if (!activeDeck) return;
    try {
      await apiRequest(`/api/flashcards/cards/${cardId}`, { method: 'DELETE' });
      await openDeck(activeDeck.id);
      await loadAll();
    } catch {
      notify('Could not delete card.', 'error');
    }
  };

  const handleDeleteDeck = async (deckId: string) => {
    try {
      await apiRequest(`/api/flashcards/decks/${deckId}`, { method: 'DELETE' });
      notify('Deck deleted.', 'success');
      setActiveDeck(null);
      await loadAll();
    } catch {
      notify('Could not delete deck.', 'error');
    }
  };

  if (activeDeck) {
    const masteredCount = cards.filter((c) => c.mastered).length;
    const dueCount = cards.filter((c) => new Date(c.nextReviewAt).getTime() <= Date.now()).length;
    const currentCard = studyQueue[studyIndex];

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setActiveDeck(null)}
            className="inline-flex items-center gap-1.5 text-sm text-[#57534E] dark:text-[#9AA5B4] hover:text-[#1C1917] dark:hover:text-white"
          >
            <ArrowLeft className="w-4 h-4" />
            All decks
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={dueCount === 0}
              onClick={() => startStudy(true, false)}
              className="px-3.5 py-2 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-xs font-medium disabled:opacity-40 whitespace-nowrap"
            >
              Review Due ({dueCount})
            </button>
            <button
              type="button"
              disabled={cards.length === 0}
              onClick={() => startStudy(false, true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] text-xs font-medium disabled:opacity-40 whitespace-nowrap"
            >
              <Shuffle className="w-3.5 h-3.5" />
              Shuffle All
            </button>
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={() => onShareDeckToCommunity(activeDeck.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-xs font-medium whitespace-nowrap"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteDeck(activeDeck.id)}
                  aria-label="Delete deck"
                  className="p-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-[#57534E] hover:text-red-600"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        <div className="border-b border-[#E4E0D8] dark:border-[#283341] pb-4">
          <h1 className="font-display text-2xl sm:text-3xl font-medium tracking-tight">{activeDeck.title}</h1>
          <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1.5 tabular-nums">
            {activeDeck.subject} · {cards.length} cards · {masteredCount} mastered · {dueCount} due for review
          </p>
        </div>

        {deckMode === 'study' ? (
          <div className="max-w-2xl mx-auto space-y-5">
            {!currentCard ? (
              <div className="text-center p-10 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
                <CheckCircle2 className="w-8 h-8 text-[#0F5C5C] dark:text-[#38B2AC] mx-auto mb-3" />
                <h2 className="font-display text-2xl font-medium">Session complete</h2>
                <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1.5">
                  {dueOnly
                    ? 'You cleared every card due right now. Your next revision dates are updated.'
                    : 'You reviewed every card in this deck.'}
                </p>
                <div className="flex items-center justify-center gap-3 mt-5">
                  <button
                    type="button"
                    onClick={() => setDeckMode('manage')}
                    className="px-4 py-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-sm font-medium"
                  >
                    Back to Deck
                  </button>
                  <button
                    type="button"
                    onClick={() => startStudy(false, true)}
                    className="px-4 py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-sm font-medium"
                  >
                    Practice Again
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between text-xs text-[#57534E] dark:text-[#9AA5B4] tabular-nums">
                  <span>
                    Card {studyIndex + 1} of {studyQueue.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDeckMode('manage')}
                    className="hover:text-[#1C1917] dark:hover:text-white"
                  >
                    Exit study mode
                  </button>
                </div>

                {/* 3D Flip Card */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setFlipped((f) => !f)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setFlipped((f) => !f);
                  }}
                  className="perspective-1200 cursor-pointer min-h-[300px]"
                >
                  <div
                    className={`relative w-full min-h-[300px] preserve-3d transition-transform duration-300 ${
                      flipped ? 'rotate-y-180' : ''
                    }`}
                  >
                    <div className="absolute inset-0 backface-hidden rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] p-8 flex flex-col justify-between">
                      <div className="flex items-center justify-between text-xs text-[#57534E] dark:text-[#9AA5B4]">
                        <span>Prompt</span>
                        {currentCard.sourcePage && (
                          <span className="font-mono tabular-nums">p. {currentCard.sourcePage}</span>
                        )}
                      </div>
                      <p className="font-display text-2xl text-center leading-snug my-6">
                        {currentCard.front}
                      </p>
                      <div className="flex items-center justify-between text-xs text-[#57534E] dark:text-[#9AA5B4]">
                        {currentCard.hint ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setShowHint((h) => !h);
                            }}
                            className="text-[#0F5C5C] dark:text-[#38B2AC] hover:underline"
                          >
                            {showHint ? currentCard.hint : 'Show hint'}
                          </button>
                        ) : (
                          <span />
                        )}
                        <span className="inline-flex items-center gap-1">
                          <RotateCw className="w-3 h-3" /> Tap or press Space to flip
                        </span>
                      </div>
                    </div>

                    <div className="absolute inset-0 backface-hidden rotate-y-180 rounded-xl border border-[#0F5C5C]/40 dark:border-[#38B2AC]/40 bg-white dark:bg-[#161D26] p-8 flex flex-col justify-between">
                      <div className="text-xs text-[#0F5C5C] dark:text-[#38B2AC] font-medium">Answer</div>
                      <p className="text-lg text-center leading-relaxed my-6 whitespace-pre-wrap">
                        {currentCard.back}
                      </p>
                      <div className="text-xs text-center text-[#57534E] dark:text-[#9AA5B4]">
                        Rate your recall below (keys 1–4)
                      </div>
                    </div>
                  </div>
                </div>

                {flipped && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {(
                      [
                        [0, '1 · Again', 'Tomorrow'],
                        [1, '2 · Hard', 'Short interval'],
                        [2, '3 · Good', 'Standard SM-2'],
                        [3, '4 · Easy', 'Longer interval'],
                      ] as const
                    ).map(([rating, label, sub]) => (
                      <button
                        key={rating}
                        type="button"
                        disabled={ratingBusy}
                        onClick={() => handleRate(rating)}
                        className={`p-3 rounded-lg border text-center transition-colors ${
                          rating === 0
                            ? 'border-red-300 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/30'
                            : rating === 3
                            ? 'border-[#0F5C5C]/50 dark:border-[#38B2AC]/50 hover:bg-[#0F5C5C]/10'
                            : 'border-[#E4E0D8] dark:border-[#283341] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733]'
                        } bg-white dark:bg-[#161D26]`}
                      >
                        <div className="text-xs font-semibold">{label}</div>
                        <div className="text-[11px] text-[#57534E] dark:text-[#9AA5B4] mt-0.5">{sub}</div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {canEdit && (
              <form
                onSubmit={handleSaveCard}
                className="lg:col-span-4 h-fit p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-3.5"
              >
                <h2 className="text-sm font-semibold">{editingCardId ? 'Edit Card' : 'Add Flashcard'}</h2>
                <div>
                  <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">Front (Question)</label>
                  <textarea
                    rows={3}
                    required
                    value={cardFront}
                    onChange={(e) => setCardFront(e.target.value)}
                    placeholder="What is the time complexity of merge sort?"
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">Back (Answer)</label>
                  <textarea
                    rows={3}
                    required
                    value={cardBack}
                    onChange={(e) => setCardBack(e.target.value)}
                    placeholder="O(n log n) in best, average, and worst cases."
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">Hint (Optional)</label>
                  <input
                    type="text"
                    value={cardHint}
                    onChange={(e) => setCardHint(e.target.value)}
                    placeholder="Think about divide-and-conquer recursion depth."
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                  />
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={savingCard}
                    className="flex-1 py-2 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium disabled:opacity-60"
                  >
                    {editingCardId ? 'Update Card' : 'Add Card'}
                  </button>
                  {editingCardId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCardId(null);
                        setCardFront('');
                        setCardBack('');
                        setCardHint('');
                      }}
                      className="px-3 py-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-sm"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            )}

            <div className={`${canEdit ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-3`}>
              {cards.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] text-sm text-[#57534E] dark:text-[#9AA5B4]">
                  No cards in this deck yet. Add your first question using the form.
                </div>
              ) : (
                cards.map((c) => {
                  const isDue = new Date(c.nextReviewAt).getTime() <= Date.now();
                  return (
                    <article
                      key={c.id}
                      className="p-4 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] flex items-start justify-between gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold">{c.front}</p>
                        <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1 whitespace-pre-wrap">
                          {c.back}
                        </p>
                        <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-2 tabular-nums">
                          {c.mastered ? 'Mastered' : isDue ? 'Due now' : `Next review ${formatDateShort(c.nextReviewAt)}`}
                          {c.sourcePage ? ` · p. ${c.sourcePage}` : ''}
                          {c.intervalDays > 0 ? ` · ${c.intervalDays}d interval` : ''}
                        </p>
                      </div>
                      {canEdit && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            aria-label="Edit card"
                            onClick={() => {
                              setEditingCardId(c.id);
                              setCardFront(c.front);
                              setCardBack(c.back);
                              setCardHint(c.hint);
                            }}
                            className="p-1.5 text-[#57534E] hover:text-[#1C1917] dark:text-[#9AA5B4] dark:hover:text-white"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Delete card"
                            onClick={() => handleDeleteCard(c.id)}
                            className="p-1.5 text-[#57534E] hover:text-red-600 dark:text-[#9AA5B4] dark:hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Smart Flashcards</h1>
          <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1">
            Auto-generate spaced-repetition decks from lecture documents or build custom cards manually.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreateMode(docs.length > 0 ? 'generate' : 'manual');
            setShowCreateModal(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          New Deck
        </button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-40 rounded-xl bg-[#EFECE6] dark:bg-[#1E2733] animate-pulse" />
          ))}
        </div>
      ) : decks.length === 0 ? (
        <div className="p-10 text-center rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
          <Layers className="w-6 h-6 mx-auto text-[#0F5C5C] dark:text-[#38B2AC] mb-3" />
          <h2 className="font-display text-2xl font-medium">No flashcard decks yet</h2>
          <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1.5 max-w-md mx-auto">
            Create a deck manually or generate high-yield recall cards directly from any uploaded lecture document.
          </p>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="mt-5 px-4 py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-sm font-medium"
          >
            Create First Deck
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {decks.map((d) => {
            const pct = d.totalCards > 0 ? Math.round((d.masteredCards / d.totalCards) * 100) : 0;
            return (
              <article
                key={d.id}
                onClick={() => openDeck(d.id)}
                className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] hover:border-[#0F5C5C]/50 dark:hover:border-[#38B2AC]/50 transition-colors cursor-pointer flex flex-col justify-between"
              >
                <div>
                  <h3 className="text-base font-semibold line-clamp-2">{d.title}</h3>
                  <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1 tabular-nums">
                    {d.subject} · {d.totalCards} cards · {d.dueCards} due
                  </p>
                </div>
                <div className="mt-5">
                  <div className="flex items-center justify-between text-xs mb-1.5 tabular-nums">
                    <span className="text-[#57534E] dark:text-[#9AA5B4]">Mastery</span>
                    <span className="font-medium">
                      {d.masteredCards}/{d.totalCards} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#EFECE6] dark:bg-[#1E2733] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#0F5C5C] dark:bg-[#38B2AC]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Generate Deck Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="w-full max-w-md rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-medium">Create Flashcard Deck</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-xs text-[#57534E] hover:text-[#1C1917] dark:text-[#9AA5B4]"
              >
                Close
              </button>
            </div>

            <div className="flex gap-1 p-1 rounded-lg bg-[#EFECE6] dark:bg-[#1E2733]">
              <button
                type="button"
                onClick={() => setCreateMode('generate')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md ${
                  createMode === 'generate'
                    ? 'bg-white dark:bg-[#161D26] shadow-sm'
                    : 'text-[#57534E] dark:text-[#9AA5B4]'
                }`}
              >
                From Document (AI)
              </button>
              <button
                type="button"
                onClick={() => setCreateMode('manual')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md ${
                  createMode === 'manual'
                    ? 'bg-white dark:bg-[#161D26] shadow-sm'
                    : 'text-[#57534E] dark:text-[#9AA5B4]'
                }`}
              >
                Manual Deck
              </button>
            </div>

            <form onSubmit={handleCreateDeck} className="space-y-3.5">
              {createMode === 'generate' ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                      Source Document
                    </label>
                    <select
                      required
                      value={genDocId}
                      onChange={(e) => setGenDocId(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                    >
                      <option value="">Select a document…</option>
                      {docs.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                        Card Count
                      </label>
                      <input
                        type="number"
                        min={3}
                        max={25}
                        value={genCount}
                        onChange={(e) => setGenCount(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                        Deck Title (Optional)
                      </label>
                      <input
                        type="text"
                        value={newTitle}
                        onChange={(e) => setNewTitle(e.target.value)}
                        placeholder="Auto-named"
                        className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                      Topic Focus (Optional)
                    </label>
                    <input
                      type="text"
                      value={genFocus}
                      onChange={(e) => setGenFocus(e.target.value)}
                      placeholder="e.g. Definitions and theorems in Chapter 2"
                      className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                      Deck Title
                    </label>
                    <input
                      type="text"
                      required
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="Thermodynamics Laws"
                      className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                      Subject
                    </label>
                    <input
                      type="text"
                      value={newSubject}
                      onChange={(e) => setNewSubject(e.target.value)}
                      placeholder="Physics"
                      className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
                      Description (Optional)
                    </label>
                    <input
                      type="text"
                      value={newDesc}
                      onChange={(e) => setNewDesc(e.target.value)}
                      placeholder="Midterm prep cards"
                      className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={creating}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium disabled:opacity-60"
              >
                {creating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Generating…
                  </>
                ) : createMode === 'generate' ? (
                  <>
                    <Sparkles className="w-4 h-4" />
                    Generate Deck
                  </>
                ) : (
                  'Create Deck'
                )}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
