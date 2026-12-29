import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search,
  Star,
  Calendar,
  ExternalLink,
  CheckCircle2,
  MessageSquare,
  Send,
  ShieldCheck,
  GraduationCap,
} from 'lucide-react';
import { apiRequest, formatDateTime, getInitials, getWsUrl, safeHref } from '../lib/api.ts';
import type { ChatMessage, TutorBooking, TutorProfile, User } from '../lib/types.ts';
import { useToast } from './Toast.tsx';

interface MarketplaceViewProps {
  user: User;
}

export function MarketplaceView({ user }: MarketplaceViewProps) {
  const { notify } = useToast();
  const [tab, setTab] = useState<'browse' | 'bookings' | 'become' | 'admin'>('browse');
  const [tutors, setTutors] = useState<TutorProfile[]>([]);
  const [adminTutors, setAdminTutors] = useState<TutorProfile[]>([]);
  const [myProfile, setMyProfile] = useState<TutorProfile | null>(null);
  const [bookings, setBookings] = useState<TutorBooking[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Tutor registration form
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const [subjectsText, setSubjectsText] = useState('');
  const [hourlyRate, setHourlyRate] = useState(35);
  const [currency, setCurrency] = useState<'USD' | 'EUR' | 'GBP' | 'CAD' | 'AUD' | 'NGN'>('USD');
  const [credentials, setCredentials] = useState('');
  const [availabilityNote, setAvailabilityNote] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Booking modal
  const [bookingTutor, setBookingTutor] = useState<TutorProfile | null>(null);
  const [bSubject, setBSubject] = useState('');
  const [bDate, setBDate] = useState('');
  const [bDuration, setBDuration] = useState(60);
  const [bNotes, setBNotes] = useState('');
  const [bookingBusy, setBookingBusy] = useState(false);

  // Meeting URL & Payment Request & Review inputs
  const [meetingDraft, setMeetingDraft] = useState<Record<string, string>>({});
  const [payAmount, setPayAmount] = useState<Record<string, string>>({});
  const [payUrl, setPayUrl] = useState<Record<string, string>>({});
  const [payNote, setPayNote] = useState<Record<string, string>>({});
  const [reviewRating, setReviewRating] = useState<Record<string, number>>({});
  const [reviewText, setReviewText] = useState<Record<string, string>>({});

  // Real-time Booking DM Chat
  const [chatBooking, setChatBooking] = useState<TutorBooking | null>(null);
  const [dmMessages, setDmMessages] = useState<ChatMessage[]>([]);
  const [dmDraft, setDmDraft] = useState('');
  const [dmConnected, setDmConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const qs = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : '';
      const [tRes, bRes] = await Promise.all([
        apiRequest<{ tutors: TutorProfile[]; myProfile: TutorProfile | null }>(`/api/marketplace/tutors${qs}`),
        apiRequest<{ bookings: TutorBooking[] }>('/api/marketplace/bookings'),
      ]);
      setTutors(tRes.tutors);
      setMyProfile(tRes.myProfile);
      setBookings(bRes.bookings);

      if (tRes.myProfile) {
        setHeadline(tRes.myProfile.headline);
        setBio(tRes.myProfile.bio);
        setSubjectsText(tRes.myProfile.subjects.join(', '));
        setHourlyRate(tRes.myProfile.hourlyRate);
        setCurrency((tRes.myProfile.currency as typeof currency) || 'USD');
        setCredentials(tRes.myProfile.credentials);
        setAvailabilityNote(tRes.myProfile.availabilityNote);
      }

      if (user.role === 'admin') {
        const aRes = await apiRequest<{ tutors: TutorProfile[] }>('/api/marketplace/tutors?scope=admin');
        setAdminTutors(aRes.tutors);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load marketplace.', 'error');
    } finally {
      setLoading(false);
    }
  }, [search, user.role, notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // WebSocket DM chat for active booking
  useEffect(() => {
    if (!chatBooking) {
      wsRef.current?.close();
      wsRef.current = null;
      setDmConnected(false);
      return;
    }
    let cancelled = false;
    apiRequest<{ messages: ChatMessage[] }>(`/api/marketplace/bookings/${chatBooking.id}/messages`)
      .then((res) => {
        if (!cancelled) setDmMessages(res.messages);
      })
      .catch(() => {});

    const ws = new WebSocket(getWsUrl('/ws/chat'));
    wsRef.current = ws;
    ws.onopen = () => {
      if (cancelled) return ws.close();
      setDmConnected(true);
      ws.send(JSON.stringify({ type: 'join', roomType: 'booking', roomId: chatBooking.id }));
    };
    ws.onmessage = (ev) => {
      const data = JSON.parse(ev.data);
      if (data.type === 'message' && data.message) {
        const inc: ChatMessage = data.message;
        setDmMessages((prev) => (prev.some((m) => m.id === inc.id) ? prev : [...prev, inc]));
      }
    };
    ws.onclose = () => setDmConnected(false);

    return () => {
      cancelled = true;
      ws.close();
      wsRef.current = null;
    };
  }, [chatBooking]);

  const handleSaveTutorProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProfile) return;
    setSavingProfile(true);
    try {
      const subjects = subjectsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await apiRequest('/api/marketplace/profile', {
        method: 'POST',
        body: JSON.stringify({
          headline: headline.trim(),
          bio: bio.trim(),
          subjects,
          hourlyRate: Number(hourlyRate),
          currency,
          credentials: credentials.trim(),
          availabilityNote: availabilityNote.trim(),
        }),
      });
      notify('Tutor profile saved.', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save tutor profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleVerifyTutor = async (id: string, status: 'verified' | 'rejected') => {
    try {
      await apiRequest(`/api/marketplace/tutors/${id}/verify`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      notify(`Tutor marked ${status}.`, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Verification update failed.', 'error');
    }
  };

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingTutor || bookingBusy) return;
    setBookingBusy(true);
    try {
      await apiRequest('/api/marketplace/bookings', {
        method: 'POST',
        body: JSON.stringify({
          tutorProfileId: bookingTutor.id,
          subject: bSubject.trim() || bookingTutor.subjects[0] || 'Tutoring',
          scheduledStart: new Date(bDate).toISOString(),
          durationMinutes: bDuration,
          notes: bNotes.trim(),
        }),
      });
      setBookingTutor(null);
      setBNotes('');
      await loadAll();
      setTab('bookings');
      notify('Session request sent.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Booking failed.', 'error');
    } finally {
      setBookingBusy(false);
    }
  };

  const updateBooking = async (id: string, body: Record<string, unknown>, msg: string) => {
    try {
      await apiRequest(`/api/marketplace/bookings/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      notify(msg, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update booking.', 'error');
    }
  };

  const sendPaymentRequest = async (b: TutorBooking) => {
    const amount = Number(payAmount[b.id] || b.estimatedAmount || 0);
    if (!amount || amount <= 0) {
      notify('Enter a valid amount.', 'error');
      return;
    }
    try {
      await apiRequest(`/api/marketplace/bookings/${b.id}/payment-request`, {
        method: 'POST',
        body: JSON.stringify({
          amount,
          currency: b.currency,
          paymentUrl: payUrl[b.id] || '',
          instructions: payNote[b.id] || '',
        }),
      });
      notify('Payment request sent.', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not send payment request.', 'error');
    }
  };

  const updatePaymentStatus = async (paymentId: string, status: 'paid' | 'refunded') => {
    try {
      await apiRequest(`/api/marketplace/payments/${paymentId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(`Payment marked ${status}.`, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update payment.', 'error');
    }
  };

  const submitReview = async (bookingId: string) => {
    try {
      await apiRequest(`/api/marketplace/bookings/${bookingId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          rating: reviewRating[bookingId] || 5,
          comment: reviewText[bookingId] || '',
        }),
      });
      notify('Review submitted.', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not submit review.', 'error');
    }
  };

  const sendDm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatBooking || !dmDraft.trim() || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(
      JSON.stringify({
        type: 'message',
        roomType: 'booking',
        roomId: chatBooking.id,
        body: dmDraft.trim(),
      })
    );
    setDmDraft('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Tutor Marketplace</h1>
          <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1">
            Connect with verified human tutors, schedule sessions, share meeting links, and track payment requests.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#EFECE6] dark:bg-[#1E2733] overflow-x-auto">
          {(
            [
              ['browse', 'Browse Tutors'],
              ['bookings', `Sessions (${bookings.length})`],
              ['become', myProfile ? 'My Tutor Profile' : 'Become a Tutor'],
              ...(user.role === 'admin' ? [['admin', 'Verification Queue'] as const] : []),
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                tab === id
                  ? 'bg-white dark:bg-[#161D26] shadow-sm'
                  : 'text-[#57534E] dark:text-[#9AA5B4]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'browse' && (
        <div className="space-y-5">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-[#57534E] dark:text-[#9AA5B4] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by subject or name…"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none"
            />
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2].map((i) => (
                <div key={i} className="h-48 rounded-xl bg-[#EFECE6] dark:bg-[#1E2733] animate-pulse" />
              ))}
            </div>
          ) : tutors.length === 0 ? (
            <div className="p-10 text-center rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
              <GraduationCap className="w-6 h-6 mx-auto text-[#0F5C5C] dark:text-[#38B2AC] mb-3" />
              <h2 className="font-display text-2xl font-medium">No verified tutors listed yet</h2>
              <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1.5 max-w-md mx-auto">
                Lumina Study displays only real registered educators. Apply to become the first verified tutor in your subject.
              </p>
              <button
                type="button"
                onClick={() => setTab('become')}
                className="mt-5 px-4 py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-sm font-medium"
              >
                Register as a Tutor
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {tutors.map((t) => (
                <article
                  key={t.id}
                  className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start gap-3">
                      {t.avatarUrl ? (
                        <img
                          src={t.avatarUrl}
                          alt={t.displayName}
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 rounded-full object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-[#EFECE6] dark:bg-[#1E2733] flex items-center justify-center text-xs font-semibold shrink-0">
                          {getInitials(t.displayName)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-sm font-semibold truncate">{t.displayName}</h3>
                          {t.verificationStatus === 'verified' && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#0F5C5C] dark:text-[#38B2AC] shrink-0" />
                          )}
                        </div>
                        <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] truncate">
                          {t.verificationStatus === 'verified' ? 'Verified tutor' : `Status: ${t.verificationStatus}`}
                          {t.avgRating !== null ? ` · ${t.avgRating} (${t.reviewCount})` : ''}
                        </p>
                      </div>
                    </div>
                    <p className="text-sm font-medium mt-3">{t.headline}</p>
                    <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1.5 line-clamp-3 leading-relaxed">
                      {t.bio}
                    </p>
                    <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-2.5">
                      {t.subjects.join(' · ')}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-[#E4E0D8] dark:border-[#283341] flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-medium tabular-nums">
                      {t.currency} {t.hourlyRate}/hr
                    </span>
                    {t.userId !== user.id && t.verificationStatus === 'verified' && (
                      <button
                        type="button"
                        onClick={() => {
                          setBookingTutor(t);
                          setBSubject(t.subjects[0] || '');
                        }}
                        className="px-3.5 py-1.5 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium"
                      >
                        Book Session
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'bookings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-4">
            {bookings.length === 0 ? (
              <div className="p-8 text-center rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] text-sm text-[#57534E] dark:text-[#9AA5B4]">
                <Calendar className="w-5 h-5 mx-auto mb-2 opacity-60" />
                No tutoring bookings yet.
              </div>
            ) : (
              bookings.map((b) => {
                const meetingHref = b.meetingUrl ? safeHref(b.meetingUrl) : null;
                return (
                  <article
                    key={b.id}
                    className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-3.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-semibold">{b.subject}</h3>
                        <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] tabular-nums mt-0.5">
                          {formatDateTime(b.scheduledStart)} · {b.durationMinutes} min ·{' '}
                          {b.isTutorView ? `Student: ${b.studentName}` : `Tutor: ${b.tutorName}`} · {b.status}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setChatBooking(b)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-xs font-medium"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Message
                      </button>
                    </div>

                    {b.notes && <p className="text-sm text-[#57534E] dark:text-[#9AA5B4]">{b.notes}</p>}

                    {/* Meeting URL */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {meetingHref && (
                        <a
                          href={meetingHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#0F5C5C] dark:text-[#38B2AC] font-medium hover:underline"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Join online session
                        </a>
                      )}
                      {b.isTutorView && b.status !== 'cancelled' && (
                        <div className="flex items-center gap-2 w-full sm:w-auto">
                          <input
                            type="url"
                            value={meetingDraft[b.id] ?? b.meetingUrl}
                            onChange={(e) => setMeetingDraft((p) => ({ ...p, [b.id]: e.target.value }))}
                            placeholder="https://meet.example.com/..."
                            className="flex-1 sm:w-60 px-2.5 py-1.5 rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateBooking(b.id, { meetingUrl: meetingDraft[b.id] ?? '' }, 'Meeting link saved.')
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#283341] font-medium"
                          >
                            Save Link
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Booking lifecycle controls */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E4E0D8]/70 dark:border-[#283341]/70">
                      {b.isTutorView && b.status === 'requested' && (
                        <button
                          type="button"
                          onClick={() => updateBooking(b.id, { status: 'confirmed' }, 'Session confirmed.')}
                          className="px-3 py-1.5 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium"
                        >
                          Confirm Session
                        </button>
                      )}
                      {b.isTutorView && b.status === 'confirmed' && (
                        <button
                          type="button"
                          onClick={() => updateBooking(b.id, { status: 'completed' }, 'Session marked completed.')}
                          className="px-3 py-1.5 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium"
                        >
                          Mark Completed
                        </button>
                      )}
                      {(b.status === 'requested' || b.status === 'confirmed') && (
                        <button
                          type="button"
                          onClick={() => updateBooking(b.id, { status: 'cancelled' }, 'Session cancelled.')}
                          className="px-3 py-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-xs"
                        >
                          Cancel
                        </button>
                      )}
                    </div>

                    {/* Payment Requests */}
                    <div className="space-y-2 pt-2 border-t border-[#E4E0D8]/70 dark:border-[#283341]/70">
                      <p className="text-xs font-semibold">Payment Requests</p>
                      {b.payments.map((pr) => {
                        const prHref = pr.paymentUrl ? safeHref(pr.paymentUrl) : null;
                        return (
                          <div
                            key={pr.id}
                            className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] text-xs"
                          >
                            <div>
                              <span className="font-mono font-medium tabular-nums">
                                {pr.currency} {pr.amount}
                              </span>{' '}
                              · <span className="capitalize">{pr.status}</span>
                              {pr.instructions && <p className="text-[#57534E] dark:text-[#9AA5B4] mt-0.5">{pr.instructions}</p>}
                              {prHref && (
                                <a
                                  href={prHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[#0F5C5C] dark:text-[#38B2AC] hover:underline"
                                >
                                  Open checkout link
                                </a>
                              )}
                            </div>
                            {pr.status === 'requested' && (
                              <button
                                type="button"
                                onClick={() => updatePaymentStatus(pr.id, 'paid')}
                                className="px-2.5 py-1 rounded bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] font-medium"
                              >
                                Mark Paid
                              </button>
                            )}
                          </div>
                        );
                      })}
                      {b.isTutorView && b.status !== 'cancelled' && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="number"
                            min={1}
                            step="0.01"
                            value={payAmount[b.id] ?? String(b.estimatedAmount)}
                            onChange={(e) => setPayAmount((p) => ({ ...p, [b.id]: e.target.value }))}
                            placeholder="Amount"
                            className="px-2.5 py-1.5 text-xs rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] tabular-nums"
                          />
                          <input
                            type="url"
                            value={payUrl[b.id] ?? ''}
                            onChange={(e) => setPayUrl((p) => ({ ...p, [b.id]: e.target.value }))}
                            placeholder="Checkout URL (optional)"
                            className="px-2.5 py-1.5 text-xs rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
                          />
                          <button
                            type="button"
                            onClick={() => sendPaymentRequest(b)}
                            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E4E0D8] dark:border-[#283341] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733]"
                          >
                            Send Payment Request
                          </button>
                          <input
                            type="text"
                            value={payNote[b.id] ?? ''}
                            onChange={(e) => setPayNote((p) => ({ ...p, [b.id]: e.target.value }))}
                            placeholder="Payment instructions (optional)"
                            className="sm:col-span-3 px-2.5 py-1.5 text-xs rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
                          />
                        </div>
                      )}
                    </div>

                    {/* Review after completion */}
                    {!b.isTutorView && b.status === 'completed' && !b.review && (
                      <div className="space-y-2 pt-2 border-t border-[#E4E0D8]/70 dark:border-[#283341]/70">
                        <p className="text-xs font-semibold">Leave a Review</p>
                        <div className="flex items-center gap-1">
                          {[1, 2, 3, 4, 5].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setReviewRating((r) => ({ ...r, [b.id]: n }))}
                              className="p-0.5"
                            >
                              <Star
                                className={`w-4 h-4 ${
                                  n <= (reviewRating[b.id] || 5)
                                    ? 'fill-[#B45309] text-[#B45309] dark:fill-[#F59E0B] dark:text-[#F59E0B]'
                                    : 'text-[#57534E]'
                                }`}
                              />
                            </button>
                          ))}
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={reviewText[b.id] || ''}
                            onChange={(e) => setReviewText((r) => ({ ...r, [b.id]: e.target.value }))}
                            placeholder="Share feedback on this session…"
                            className="flex-1 px-2.5 py-1.5 text-xs rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
                          />
                          <button
                            type="button"
                            onClick={() => submitReview(b.id)}
                            className="px-3 py-1.5 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium"
                          >
                            Submit
                          </button>
                        </div>
                      </div>
                    )}
                    {b.review && (
                      <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] pt-2 border-t border-[#E4E0D8]/70 dark:border-[#283341]/70">
                        Review: {b.review.rating}/5 — {b.review.comment || 'No comment.'}
                      </p>
                    )}
                  </article>
                );
              })
            )}
          </div>

          {/* Direct Message Panel */}
          <section className="lg:col-span-5 flex flex-col rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] min-h-[380px] max-h-[65vh] overflow-hidden">
            {!chatBooking ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[#57534E] dark:text-[#9AA5B4]">
                <MessageSquare className="w-5 h-5 mb-2 opacity-60" />
                <p className="text-sm font-medium text-[#1C1917] dark:text-[#ECEFF4]">Select a session to message</p>
              </div>
            ) : (
              <>
                <div className="px-4 py-3 border-b border-[#E4E0D8] dark:border-[#283341]">
                  <p className="text-sm font-semibold">
                    {chatBooking.isTutorView ? chatBooking.studentName : chatBooking.tutorName}
                  </p>
                  <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">
                    {chatBooking.subject} · {dmConnected ? 'Connected' : 'Connecting…'}
                  </p>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                  {dmMessages.map((m) => {
                    const mine = m.senderId === user.id;
                    return (
                      <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[82%] px-3 py-2 rounded-xl text-sm ${
                            mine
                              ? 'bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A]'
                              : 'bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]'
                          }`}
                        >
                          {m.body}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <form onSubmit={sendDm} className="p-3 border-t border-[#E4E0D8] dark:border-[#283341] flex gap-2">
                  <input
                    type="text"
                    value={dmDraft}
                    onChange={(e) => setDmDraft(e.target.value)}
                    placeholder="Write a message…"
                    className="flex-1 px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!dmConnected || !dmDraft.trim()}
                    className="px-3.5 py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </>
            )}
          </section>
        </div>
      )}

      {tab === 'become' && (
        <form
          onSubmit={handleSaveTutorProfile}
          className="max-w-2xl p-6 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl font-medium">
              {myProfile ? 'Update Tutor Profile' : 'Register as a Human Tutor'}
            </h2>
            {myProfile && (
              <span className="text-xs font-medium capitalize text-[#0F5C5C] dark:text-[#38B2AC]">
                Verification: {myProfile.verificationStatus}
              </span>
            )}
          </div>
          <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">
            Submitted tutor profiles are reviewed before appearing publicly in the marketplace.
          </p>
          <div>
            <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">Headline</label>
            <input
              type="text"
              required
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="PhD Candidate in Applied Mathematics"
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">Bio & Teaching Style</label>
            <textarea
              rows={4}
              required
              minLength={20}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Describe your background, courses you teach, and how you help students prepare for exams…"
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
              Subjects (comma-separated)
            </label>
            <input
              type="text"
              required
              value={subjectsText}
              onChange={(e) => setSubjectsText(e.target.value)}
              placeholder="Linear Algebra, Calculus, Probability"
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">Hourly Rate</label>
              <input
                type="number"
                min={0}
                step="0.5"
                required
                value={hourlyRate}
                onChange={(e) => setHourlyRate(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as typeof currency)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
              >
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="CAD">CAD</option>
                <option value="AUD">AUD</option>
                <option value="NGN">NGN</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
              Credentials / Degrees
            </label>
            <input
              type="text"
              value={credentials}
              onChange={(e) => setCredentials(e.target.value)}
              placeholder="MSc Statistics, Teaching Assistant for MATH 204"
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1">
              Availability Note
            </label>
            <input
              type="text"
              value={availabilityNote}
              onChange={(e) => setAvailabilityNote(e.target.value)}
              placeholder="Weekdays 5–9 PM, Weekends flexible"
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="px-5 py-2.5 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-sm font-medium disabled:opacity-60"
          >
            {savingProfile ? 'Saving…' : myProfile ? 'Update Profile' : 'Submit for Verification'}
          </button>
        </form>
      )}

      {tab === 'admin' && user.role === 'admin' && (
        <div className="space-y-3 max-w-3xl">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="w-4 h-4 text-[#0F5C5C] dark:text-[#38B2AC]" />
            Tutor Verification Queue
          </div>
          {adminTutors.length === 0 ? (
            <p className="text-sm text-[#57534E] dark:text-[#9AA5B4]">No tutor applications submitted yet.</p>
          ) : (
            adminTutors.map((t) => (
              <div
                key={t.id}
                className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] flex flex-wrap items-start justify-between gap-4"
              >
                <div className="max-w-lg">
                  <p className="text-sm font-semibold">
                    {t.displayName} · <span className="capitalize font-normal">{t.verificationStatus}</span>
                  </p>
                  <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-0.5">{t.headline}</p>
                  <p className="text-xs mt-1.5">{t.credentials || 'No credentials listed'}</p>
                  <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1">{t.subjects.join(' · ')}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleVerifyTutor(t.id, 'verified')}
                    className="px-3 py-1.5 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium"
                  >
                    Verify
                  </button>
                  <button
                    type="button"
                    onClick={() => handleVerifyTutor(t.id, 'rejected')}
                    className="px-3 py-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-xs"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Booking Modal */}
      {bookingTutor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form
            onSubmit={handleCreateBooking}
            className="w-full max-w-md rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-medium">Book with {bookingTutor.displayName}</h2>
              <button type="button" onClick={() => setBookingTutor(null)} className="text-xs text-[#57534E]">
                Close
              </button>
            </div>
            <div>
              <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">Subject</label>
              <input
                type="text"
                required
                value={bSubject}
                onChange={(e) => setBSubject(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">Date & Time</label>
              <input
                type="datetime-local"
                required
                value={bDate}
                onChange={(e) => setBDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">Duration (minutes)</label>
              <select
                value={bDuration}
                onChange={(e) => setBDuration(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
              >
                <option value={30}>30 minutes</option>
                <option value={60}>60 minutes</option>
                <option value={90}>90 minutes</option>
                <option value={120}>120 minutes</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">What would you like to cover?</label>
              <textarea
                rows={3}
                value={bNotes}
                onChange={(e) => setBNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
              />
            </div>
            <button
              type="submit"
              disabled={bookingBusy}
              className="w-full py-2.5 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-sm font-medium disabled:opacity-60"
            >
              {bookingBusy ? 'Requesting…' : 'Send Booking Request'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
