import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Heart,
  Bookmark,
  MessageCircle,
  Share2,
  Paperclip,
  Code2,
  Send,
  Users,
  Plus,
  Copy,
  Trash2,
  Lock,
  Globe,
  Search,
  Layers,
  X,
  FileText,
} from 'lucide-react';
import { apiRequest, formatRelativeTime, getInitials, getWsUrl } from '../lib/api.ts';
import { ASSETS } from '../lib/assets.ts';
import type {
  ChatMessage,
  CommunityPost,
  FlashcardDeck,
  PostComment,
  StudyGroup,
  User,
} from '../lib/types.ts';
import { useToast } from './Toast.tsx';

interface CommunityViewProps {
  user: User;
  initialSharedDeckId: string | null;
  onConsumeInitialDeck: () => void;
}

export function CommunityView({ user, initialSharedDeckId, onConsumeInitialDeck }: CommunityViewProps) {
  const { notify } = useToast();
  const [subTab, setSubTab] = useState<'feed' | 'groups'>('feed');
  const [filter, setFilter] = useState<'all' | 'groups' | 'bookmarked' | 'decks'>('all');
  const [search, setSearch] = useState('');

  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [groups, setGroups] = useState<StudyGroup[]>([]);
  const [myDecks, setMyDecks] = useState<FlashcardDeck[]>([]);
  const [loading, setLoading] = useState(true);

  // Post composer
  const [showComposer, setShowComposer] = useState(false);
  const [postTitle, setPostTitle] = useState('');
  const [postBody, setPostBody] = useState('');
  const [postSubject, setPostSubject] = useState('General');
  const [postGroupId, setPostGroupId] = useState('');
  const [postDeckId, setPostDeckId] = useState('');
  const [showCodeField, setShowCodeField] = useState(false);
  const [codeLang, setCodeLang] = useState('python');
  const [codeSnippet, setCodeSnippet] = useState('');
  const [postFile, setPostFile] = useState<File | null>(null);
  const [posting, setPosting] = useState(false);

  // Comments
  const [openCommentsPostId, setOpenCommentsPostId] = useState<string | null>(null);
  const [commentsMap, setCommentsMap] = useState<Record<string, PostComment[]>>({});
  const [commentText, setCommentText] = useState('');
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [commentImage, setCommentImage] = useState<File | null>(null);
  const [commentBusy, setCommentBusy] = useState(false);

  // Groups & real-time WebSocket chat
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [gName, setGName] = useState('');
  const [gSubject, setGSubject] = useState('');
  const [gDesc, setGDesc] = useState('');
  const [gVis, setGVis] = useState<'public' | 'private'>('public');
  const [joinCode, setJoinCode] = useState('');

  const [activeGroup, setActiveGroup] = useState<StudyGroup | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ filter });
      if (search.trim()) qs.set('q', search.trim());
      const [pRes, gRes, dRes] = await Promise.all([
        apiRequest<{ posts: CommunityPost[] }>(`/api/community/posts?${qs.toString()}`),
        apiRequest<{ groups: StudyGroup[] }>('/api/community/groups'),
        apiRequest<{ decks: FlashcardDeck[] }>('/api/flashcards/decks'),
      ]);
      setPosts(pRes.posts);
      setGroups(gRes.groups);
      setMyDecks(dRes.decks);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load community.', 'error');
    } finally {
      setLoading(false);
    }
  }, [filter, search, notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (initialSharedDeckId) {
      setSubTab('feed');
      setShowComposer(true);
      setPostDeckId(initialSharedDeckId);
      onConsumeInitialDeck();
    }
  }, [initialSharedDeckId, onConsumeInitialDeck]);

  // Real-time WebSocket connection for active study group chat
  useEffect(() => {
    if (!activeGroup || !activeGroup.isMember) {
      wsRef.current?.close();
      wsRef.current = null;
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;

    const loadHistory = async () => {
      try {
        const res = await apiRequest<{ messages: ChatMessage[] }>(
          `/api/community/groups/${activeGroup.id}/messages`
        );
        if (!cancelled) setChatMessages(res.messages);
      } catch {
        // ignore
      }
    };

    const connect = () => {
      if (cancelled) return;
      const ws = new WebSocket(getWsUrl('/ws/chat'));
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        setWsConnected(true);
        ws.send(JSON.stringify({ type: 'join', roomType: 'group', roomId: activeGroup.id }));
      };

      ws.onmessage = (ev) => {
        const data = JSON.parse(ev.data);
        if (data.type === 'message' && data.message) {
          const incoming: ChatMessage = data.message;
          setChatMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
          );
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!cancelled) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
    };

    loadHistory();
    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [activeGroup]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (posting) return;
    setPosting(true);
    try {
      const form = new FormData();
      form.append('title', postTitle);
      form.append('body', postBody);
      form.append('subject', postSubject || 'General');
      if (postGroupId) form.append('groupId', postGroupId);
      if (postDeckId) form.append('sharedDeckId', postDeckId);
      if (showCodeField && codeSnippet.trim()) {
        form.append('codeSnippet', codeSnippet);
        form.append('codeLanguage', codeLang);
      }
      if (postFile) form.append('attachment', postFile);

      const res = await apiRequest<{ post: CommunityPost }>('/api/community/posts', {
        method: 'POST',
        body: form,
      });
      setPosts((prev) => [res.post, ...prev]);
      setPostTitle('');
      setPostBody('');
      setCodeSnippet('');
      setShowCodeField(false);
      setPostFile(null);
      setPostDeckId('');
      setPostGroupId('');
      setShowComposer(false);
      notify('Post published.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not publish post.', 'error');
    } finally {
      setPosting(false);
    }
  };

  const handleToggleLike = async (post: CommunityPost) => {
    const optimistic = {
      ...post,
      liked: !post.liked,
      likesCount: post.likesCount + (post.liked ? -1 : 1),
    };
    setPosts((prev) => prev.map((p) => (p.id === post.id ? optimistic : p)));
    try {
      const res = await apiRequest<{ liked: boolean; likesCount: number }>(
        `/api/community/posts/${post.id}/like`,
        { method: 'POST' }
      );
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, liked: res.liked, likesCount: res.likesCount } : p))
      );
    } catch {
      setPosts((prev) => prev.map((p) => (p.id === post.id ? post : p)));
    }
  };

  const handleToggleBookmark = async (post: CommunityPost) => {
    setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, bookmarked: !p.bookmarked } : p)));
    try {
      const res = await apiRequest<{ bookmarked: boolean }>(
        `/api/community/posts/${post.id}/bookmark`,
        { method: 'POST' }
      );
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, bookmarked: res.bookmarked } : p))
      );
    } catch {
      setPosts((prev) => prev.map((p) => (p.id === post.id ? post : p)));
    }
  };

  const handleDeletePost = async (postId: string) => {
    try {
      await apiRequest(`/api/community/posts/${postId}`, { method: 'DELETE' });
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      notify('Post deleted.', 'success');
    } catch {
      notify('Could not delete post.', 'error');
    }
  };

  const toggleComments = async (postId: string) => {
    if (openCommentsPostId === postId) {
      setOpenCommentsPostId(null);
      return;
    }
    setOpenCommentsPostId(postId);
    setReplyToId(null);
    try {
      const res = await apiRequest<{ comments: PostComment[] }>(`/api/community/posts/${postId}/comments`);
      setCommentsMap((prev) => ({ ...prev, [postId]: res.comments }));
    } catch {
      notify('Could not load comments.', 'error');
    }
  };

  const handleSubmitComment = async (e: React.FormEvent, postId: string) => {
    e.preventDefault();
    if (commentBusy || (!commentText.trim() && !commentImage)) return;
    setCommentBusy(true);
    try {
      const form = new FormData();
      form.append('body', commentText.trim());
      if (replyToId) form.append('parentCommentId', replyToId);
      if (commentImage) form.append('attachment', commentImage);

      const res = await apiRequest<{ comment: PostComment }>(`/api/community/posts/${postId}/comments`, {
        method: 'POST',
        body: form,
      });
      setCommentsMap((prev) => ({ ...prev, [postId]: [...(prev[postId] || []), res.comment] }));
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, commentCount: p.commentCount + 1 } : p))
      );
      setCommentText('');
      setCommentImage(null);
      setReplyToId(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not post reply.', 'error');
    } finally {
      setCommentBusy(false);
    }
  };

  const handleCloneDeck = async (deckId: string) => {
    try {
      await apiRequest(`/api/flashcards/decks/${deckId}/clone`, { method: 'POST' });
      notify('Deck copied to your Smart Flashcards library.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not clone deck.', 'error');
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ group: StudyGroup }>('/api/community/groups', {
        method: 'POST',
        body: JSON.stringify({
          name: gName.trim(),
          subject: gSubject.trim() || 'General',
          description: gDesc.trim(),
          visibility: gVis,
        }),
      });
      setGroups((prev) => [res.group, ...prev]);
      setShowGroupForm(false);
      setGName('');
      setGSubject('');
      setGDesc('');
      setActiveGroup(res.group);
      notify('Study group created.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create study group.', 'error');
    }
  };

  const handleJoinGroup = async (g: StudyGroup) => {
    try {
      await apiRequest(`/api/community/groups/${g.id}/join`, { method: 'POST' });
      await loadData();
      setActiveGroup({ ...g, isMember: true, memberCount: g.memberCount + 1 });
      notify(`Joined "${g.name}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not join group.', 'error');
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    try {
      const res = await apiRequest<{ groupName: string }>('/api/community/groups/join-code', {
        method: 'POST',
        body: JSON.stringify({ inviteCode: joinCode.trim() }),
      });
      setJoinCode('');
      await loadData();
      notify(`Joined "${res.groupName}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Invalid invite code.', 'error');
    }
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGroup || !chatDraft.trim() || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }
    wsRef.current.send(
      JSON.stringify({
        type: 'message',
        roomType: 'group',
        roomId: activeGroup.id,
        body: chatDraft.trim(),
      })
    );
    setChatDraft('');
  };

  const copyShare = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => notify(`${label} copied.`, 'success'),
      () => notify('Could not copy to clipboard.', 'error')
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Student Community</h1>
          <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1">
            Share notes, code, and flashcard decks, and chat live inside study groups.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex p-1 rounded-lg bg-[#EFECE6] dark:bg-[#1E2733]">
            <button
              type="button"
              onClick={() => setSubTab('feed')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md ${
                subTab === 'feed'
                  ? 'bg-white dark:bg-[#161D26] shadow-sm'
                  : 'text-[#57534E] dark:text-[#9AA5B4]'
              }`}
            >
              Learning Feed
            </button>
            <button
              type="button"
              onClick={() => setSubTab('groups')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md ${
                subTab === 'groups'
                  ? 'bg-white dark:bg-[#161D26] shadow-sm'
                  : 'text-[#57534E] dark:text-[#9AA5B4]'
              }`}
            >
              Study Groups ({groups.length})
            </button>
          </div>
          {subTab === 'feed' ? (
            <button
              type="button"
              onClick={() => setShowComposer((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-xs font-medium whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Post
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowGroupForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-xs font-medium whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Group
            </button>
          )}
        </div>
      </div>

      {subTab === 'feed' ? (
        <div className="space-y-6 max-w-4xl">
          {showComposer && (
            <form
              onSubmit={handleCreatePost}
              className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-3.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={postTitle}
                  onChange={(e) => setPostTitle(e.target.value)}
                  placeholder="Title (optional)"
                  className="px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                />
                <input
                  type="text"
                  value={postSubject}
                  onChange={(e) => setPostSubject(e.target.value)}
                  placeholder="Subject"
                  className="px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                />
              </div>
              <textarea
                rows={3}
                value={postBody}
                onChange={(e) => setPostBody(e.target.value)}
                placeholder="Share a question, derivation, study summary, or resource…"
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
              />

              {showCodeField && (
                <div className="space-y-2">
                  <select
                    value={codeLang}
                    onChange={(e) => setCodeLang(e.target.value)}
                    className="px-2.5 py-1 text-xs rounded bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
                  >
                    <option value="python">Python</option>
                    <option value="typescript">TypeScript</option>
                    <option value="javascript">JavaScript</option>
                    <option value="sql">SQL</option>
                    <option value="cpp">C++</option>
                    <option value="latex">LaTeX</option>
                  </select>
                  <textarea
                    rows={4}
                    value={codeSnippet}
                    onChange={(e) => setCodeSnippet(e.target.value)}
                    placeholder="Paste code or formula snippet…"
                    className="w-full px-3 py-2 font-mono text-xs rounded-lg bg-[#161D26] text-[#ECEFF4] border border-[#283341] outline-none"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={postGroupId}
                  onChange={(e) => setPostGroupId(e.target.value)}
                  className="px-3 py-2 text-xs rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
                >
                  <option value="">Public learning feed</option>
                  {groups
                    .filter((g) => g.isMember)
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        Group: {g.name}
                      </option>
                    ))}
                </select>
                <select
                  value={postDeckId}
                  onChange={(e) => setPostDeckId(e.target.value)}
                  className="px-3 py-2 text-xs rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
                >
                  <option value="">Attach flashcard deck (optional)</option>
                  {myDecks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({d.totalCards} cards)
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E4E0D8] dark:border-[#283341]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCodeField((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-xs"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    Code
                  </button>
                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-xs cursor-pointer">
                    <Paperclip className="w-3.5 h-3.5" />
                    {postFile ? postFile.name.slice(0, 18) : 'Image / Doc'}
                    <input
                      type="file"
                      className="hidden"
                      accept="image/*,.pdf,.txt,.md,.csv"
                      onChange={(e) => setPostFile(e.target.files?.[0] || null)}
                    />
                  </label>
                  {postFile && (
                    <button type="button" onClick={() => setPostFile(null)} className="text-xs text-red-500">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowComposer(false)}
                    className="px-3 py-1.5 text-xs text-[#57534E] dark:text-[#9AA5B4]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={posting}
                    className="px-4 py-1.5 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium disabled:opacity-60"
                  >
                    {posting ? 'Publishing…' : 'Publish'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#EFECE6] dark:bg-[#1E2733]">
              {(
                [
                  ['all', 'All Posts'],
                  ['groups', 'My Groups'],
                  ['decks', 'Shared Decks'],
                  ['bookmarked', 'Saved'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                    filter === id
                      ? 'bg-white dark:bg-[#161D26] shadow-sm'
                      : 'text-[#57534E] dark:text-[#9AA5B4]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9AA5B4] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search posts…"
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none"
              />
            </div>
          </div>

          {loading ? (
            <div className="space-y-4">
              {[1, 2].map((i) => (
                <div key={i} className="h-36 rounded-xl bg-[#EFECE6] dark:bg-[#1E2733] animate-pulse" />
              ))}
            </div>
          ) : posts.length === 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-12 rounded-xl overflow-hidden border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
              <div className="md:col-span-5">
                <img
                  src={ASSETS.studyCommons}
                  alt="Modern sunlit university seminar table"
                  referrerPolicy="no-referrer"
                  className="w-full h-48 md:h-full object-cover"
                />
              </div>
              <div className="md:col-span-7 p-8 flex flex-col justify-center">
                <h2 className="font-display text-2xl font-medium">No community posts yet</h2>
                <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-2 leading-relaxed">
                  Lumina Study never displays fake posts or simulated students. Share a question, code snippet, document, or flashcard deck to start the conversation.
                </p>
                <button
                  type="button"
                  onClick={() => setShowComposer(true)}
                  className="mt-4 w-fit px-4 py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-sm font-medium"
                >
                  Write the First Post
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {posts.map((p) => {
                const postComments = commentsMap[p.id] || [];
                const topComments = postComments.filter((c) => !c.parentCommentId);
                return (
                  <article
                    key={p.id}
                    className="p-5 sm:p-6 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-3.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {p.authorAvatarUrl ? (
                          <img
                            src={p.authorAvatarUrl}
                            alt={p.authorName}
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-full object-cover shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-full bg-[#EFECE6] dark:bg-[#1E2733] flex items-center justify-center text-xs font-semibold shrink-0">
                            {getInitials(p.authorName)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-semibold truncate">{p.authorName}</p>
                          <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] truncate">
                            {p.subject}
                            {p.groupName ? ` · ${p.groupName}` : ''} · {formatRelativeTime(p.createdAt)}
                          </p>
                        </div>
                      </div>
                      {(p.authorId === user.id || user.role === 'admin') && (
                        <button
                          type="button"
                          aria-label="Delete post"
                          onClick={() => handleDeletePost(p.id)}
                          className="p-1 text-[#57534E] hover:text-red-600 dark:text-[#9AA5B4]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {p.title && <h3 className="text-base font-semibold">{p.title}</h3>}
                    {p.body && <p className="text-sm leading-relaxed whitespace-pre-wrap">{p.body}</p>}

                    {p.codeSnippet && (
                      <pre className="p-3.5 rounded-lg bg-[#161D26] border border-[#283341] text-[#ECEFF4] font-mono text-xs overflow-x-auto">
                        <code>{p.codeSnippet}</code>
                      </pre>
                    )}

                    {p.attachmentUrl && (
                      <div>
                        {p.attachmentMime.startsWith('image/') ? (
                          <img
                            src={p.attachmentUrl}
                            alt={p.attachmentName || 'Post image'}
                            referrerPolicy="no-referrer"
                            className="max-h-96 rounded-lg border border-[#E4E0D8] dark:border-[#283341]"
                          />
                        ) : (
                          <a
                            href={p.attachmentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-xs font-medium text-[#0F5C5C] dark:text-[#38B2AC]"
                          >
                            <FileText className="w-4 h-4" />
                            {p.attachmentName}
                          </a>
                        )}
                      </div>
                    )}

                    {p.sharedDeck && (
                      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]">
                        <div className="flex items-center gap-2.5">
                          <Layers className="w-4 h-4 text-[#0F5C5C] dark:text-[#38B2AC]" />
                          <div>
                            <p className="text-sm font-medium">{p.sharedDeck.title}</p>
                            <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] tabular-nums">
                              {p.sharedDeck.subject} · {p.sharedDeck.cardCount} flashcards
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCloneDeck(p.sharedDeck!.id)}
                          className="px-3 py-1.5 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium"
                        >
                          Save Copy
                        </button>
                      </div>
                    )}

                    <div className="flex items-center gap-5 pt-2 border-t border-[#E4E0D8]/70 dark:border-[#283341]/70 text-xs text-[#57534E] dark:text-[#9AA5B4]">
                      <button
                        type="button"
                        onClick={() => handleToggleLike(p)}
                        className={`inline-flex items-center gap-1.5 tabular-nums ${
                          p.liked ? 'text-[#0F5C5C] dark:text-[#38B2AC] font-medium' : 'hover:text-[#1C1917] dark:hover:text-white'
                        }`}
                      >
                        <Heart className={`w-3.5 h-3.5 ${p.liked ? 'fill-current' : ''}`} />
                        {p.likesCount}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleComments(p.id)}
                        className="inline-flex items-center gap-1.5 tabular-nums hover:text-[#1C1917] dark:hover:text-white"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        {p.commentCount}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleBookmark(p)}
                        className={`inline-flex items-center gap-1.5 ${
                          p.bookmarked ? 'text-[#0F5C5C] dark:text-[#38B2AC] font-medium' : 'hover:text-[#1C1917] dark:hover:text-white'
                        }`}
                      >
                        <Bookmark className={`w-3.5 h-3.5 ${p.bookmarked ? 'fill-current' : ''}`} />
                        {p.bookmarked ? 'Saved' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => copyShare(`${window.location.origin}/?post=${p.id}`, 'Post link')}
                        className="inline-flex items-center gap-1.5 hover:text-[#1C1917] dark:hover:text-white"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        Share
                      </button>
                    </div>

                    {openCommentsPostId === p.id && (
                      <div className="pt-3 border-t border-[#E4E0D8]/70 dark:border-[#283341]/70 space-y-3">
                        {topComments.map((c) => {
                          const replies = postComments.filter((r) => r.parentCommentId === c.id);
                          return (
                            <div key={c.id} className="space-y-2">
                              <div className="p-3 rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A]">
                                <div className="flex items-center justify-between text-xs mb-1">
                                  <span className="font-semibold">{c.authorName}</span>
                                  <button
                                    type="button"
                                    onClick={() => setReplyToId(c.id)}
                                    className="text-[#0F5C5C] dark:text-[#38B2AC] hover:underline"
                                  >
                                    Reply
                                  </button>
                                </div>
                                {c.body && <p className="text-sm">{c.body}</p>}
                                {c.attachmentUrl && (
                                  <img
                                    src={c.attachmentUrl}
                                    alt={c.attachmentName || 'Comment image'}
                                    referrerPolicy="no-referrer"
                                    className="max-h-48 rounded mt-2"
                                  />
                                )}
                              </div>
                              {replies.length > 0 && (
                                <div className="pl-5 space-y-2">
                                  {replies.map((r) => (
                                    <div key={r.id} className="p-2.5 rounded-lg bg-[#F7F6F2]/70 dark:bg-[#0F141A]/70 text-sm">
                                      <p className="text-xs font-semibold mb-0.5">{r.authorName}</p>
                                      <p>{r.body}</p>
                                      {r.attachmentUrl && (
                                        <img
                                          src={r.attachmentUrl}
                                          alt={r.attachmentName || 'Reply image'}
                                          referrerPolicy="no-referrer"
                                          className="max-h-40 rounded mt-1.5"
                                        />
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}

                        <form onSubmit={(e) => handleSubmitComment(e, p.id)} className="flex items-center gap-2">
                          <label className="p-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] cursor-pointer shrink-0">
                            <Paperclip className="w-3.5 h-3.5" />
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => setCommentImage(e.target.files?.[0] || null)}
                            />
                          </label>
                          <input
                            type="text"
                            value={commentText}
                            onChange={(e) => setCommentText(e.target.value)}
                            placeholder={replyToId ? 'Write a threaded reply…' : 'Add a comment…'}
                            className="flex-1 px-3 py-2 text-xs rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                          />
                          <button
                            type="submit"
                            disabled={commentBusy}
                            className="px-3.5 py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium"
                          >
                            Reply
                          </button>
                        </form>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Group List & Join by Code */}
          <div className="lg:col-span-5 space-y-4">
            {showGroupForm && (
              <form
                onSubmit={handleCreateGroup}
                className="p-5 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-3"
              >
                <h2 className="text-sm font-semibold">Create Study Group</h2>
                <input
                  type="text"
                  required
                  value={gName}
                  onChange={(e) => setGName(e.target.value)}
                  placeholder="Group name (e.g. Calculus II Study Circle)"
                  className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                />
                <input
                  type="text"
                  value={gSubject}
                  onChange={(e) => setGSubject(e.target.value)}
                  placeholder="Subject"
                  className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                />
                <textarea
                  rows={2}
                  value={gDesc}
                  onChange={(e) => setGDesc(e.target.value)}
                  placeholder="Short description…"
                  className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                />
                <select
                  value={gVis}
                  onChange={(e) => setGVis(e.target.value as 'public' | 'private')}
                  className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
                >
                  <option value="public">Public (anyone can join)</option>
                  <option value="private">Private (invite code required)</option>
                </select>
                <button
                  type="submit"
                  className="w-full py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-sm font-medium"
                >
                  Create Group
                </button>
              </form>
            )}

            <form onSubmit={handleJoinByCode} className="flex gap-2">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="Private group invite code"
                className="flex-1 px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none uppercase font-mono"
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] text-xs font-medium whitespace-nowrap"
              >
                Join by Code
              </button>
            </form>

            {groups.length === 0 ? (
              <div className="p-8 text-center rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]">
                <Users className="w-6 h-6 mx-auto text-[#0F5C5C] dark:text-[#38B2AC] mb-2" />
                <p className="text-sm font-medium">No study groups yet</p>
                <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-1">
                  Create a public or private group to message classmates in real time.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {groups.map((g) => (
                  <div
                    key={g.id}
                    onClick={() => g.isMember && setActiveGroup(g)}
                    className={`p-4 rounded-xl border transition-colors ${
                      activeGroup?.id === g.id
                        ? 'border-[#0F5C5C] dark:border-[#38B2AC] bg-[#EFECE6]/40 dark:bg-[#1E2733]/60'
                        : 'border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26]'
                    } ${g.isMember ? 'cursor-pointer' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold">{g.name}</p>
                        <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-0.5 tabular-nums flex items-center gap-1.5">
                          {g.visibility === 'private' ? <Lock className="w-3 h-3" /> : <Globe className="w-3 h-3" />}
                          {g.subject} · {g.memberCount} member{g.memberCount === 1 ? '' : 's'}
                        </p>
                      </div>
                      {!g.isMember && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleJoinGroup(g);
                          }}
                          className="px-3 py-1 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-xs font-medium"
                        >
                          Join
                        </button>
                      )}
                    </div>
                    {g.description && (
                      <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-2">{g.description}</p>
                    )}
                    {g.isMember && g.inviteCode && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          copyShare(g.inviteCode!, 'Invite code');
                        }}
                        className="mt-2 inline-flex items-center gap-1 text-[11px] font-mono text-[#0F5C5C] dark:text-[#38B2AC]"
                      >
                        <Copy className="w-3 h-3" />
                        Code: {g.inviteCode}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Real-time WebSocket Group Chat */}
          <section className="lg:col-span-7 flex flex-col rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] min-h-[420px] max-h-[65vh] overflow-hidden">
            {!activeGroup ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[#57534E] dark:text-[#9AA5B4]">
                <MessageCircle className="w-6 h-6 mb-2 opacity-60" />
                <p className="text-sm font-medium text-[#1C1917] dark:text-[#ECEFF4]">Select a study group</p>
                <p className="text-xs mt-1">Real-time messages are saved and synced over WebSockets.</p>
              </div>
            ) : (
              <>
                <div className="px-4 py-3 border-b border-[#E4E0D8] dark:border-[#283341] flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold">{activeGroup.name}</h3>
                    <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">
                      {wsConnected ? 'Connected' : 'Reconnecting…'}
                    </p>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {chatMessages.length === 0 ? (
                    <p className="text-xs text-center text-[#57534E] dark:text-[#9AA5B4] py-8">
                      No messages yet. Say hello to your study group.
                    </p>
                  ) : (
                    chatMessages.map((m) => {
                      const mine = m.senderId === user.id;
                      return (
                        <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                          <div
                            className={`max-w-[80%] rounded-xl px-3.5 py-2 text-sm ${
                              mine
                                ? 'bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A]'
                                : 'bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]'
                            }`}
                          >
                            {!mine && <p className="text-[11px] font-semibold mb-0.5">{m.senderName}</p>}
                            <p className="whitespace-pre-wrap">{m.body}</p>
                            <p className={`text-[10px] mt-1 ${mine ? 'opacity-75' : 'text-[#57534E] dark:text-[#9AA5B4]'}`}>
                              {formatRelativeTime(m.createdAt)}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>
                <form onSubmit={handleSendChat} className="p-3 border-t border-[#E4E0D8] dark:border-[#283341] flex gap-2">
                  <input
                    type="text"
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    placeholder="Message your study group…"
                    className="flex-1 px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!wsConnected || !chatDraft.trim()}
                    className="px-4 py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-sm font-medium disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
