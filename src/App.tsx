import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  FileText,
  MessageSquare,
  AudioLines,
  Layers,
  ClipboardCheck,
  Users,
  GraduationCap,
  Moon,
  Sun,
  Menu,
  X,
  Loader2,
} from 'lucide-react';
import { apiRequest, getInitials } from './lib/api.ts';
import type { AppView, User } from './lib/types.ts';
import { ToastProvider } from './components/Toast.tsx';
import { AuthView } from './components/AuthView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { DocumentsView } from './components/DocumentsView.tsx';
import { TutorView } from './components/TutorView.tsx';
import { VoiceStudioView } from './components/VoiceStudioView.tsx';
import { FlashcardsView } from './components/FlashcardsView.tsx';
import { ExamsView } from './components/ExamsView.tsx';
import { CommunityView } from './components/CommunityView.tsx';
import { MarketplaceView } from './components/MarketplaceView.tsx';
import { ProfileView } from './components/ProfileView.tsx';

const NAV_ITEMS: { id: AppView; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'documents', label: 'Documents', icon: FileText },
  { id: 'tutor', label: 'AI Tutor', icon: MessageSquare },
  { id: 'voice', label: 'Voice Studio', icon: AudioLines },
  { id: 'flashcards', label: 'Flashcards', icon: Layers },
  { id: 'exams', label: 'Quizzes & Exams', icon: ClipboardCheck },
  { id: 'community', label: 'Community', icon: Users },
  { id: 'marketplace', label: 'Tutors', icon: GraduationCap },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Cross-module handoff context
  const [tutorDocId, setTutorDocId] = useState<string | null>(null);
  const [voiceDocId, setVoiceDocId] = useState<string | null>(null);
  const [flashcardDocId, setFlashcardDocId] = useState<string | null>(null);
  const [examDocId, setExamDocId] = useState<string | null>(null);
  const [shareDeckId, setShareDeckId] = useState<string | null>(null);

  const [isDark, setIsDark] = useState(() => document.documentElement.classList.contains('dark'));

  const toggleTheme = () => {
    setIsDark((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add('dark');
        try {
          localStorage.setItem('lumina-theme', 'dark');
        } catch {}
      } else {
        document.documentElement.classList.remove('dark');
        try {
          localStorage.setItem('lumina-theme', 'light');
        } catch {}
      }
      return next;
    });
  };

  useEffect(() => {
    apiRequest<{ user: User }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  // Automatic real study-time tracking heartbeat (every 60s when tab is visible)
  useEffect(() => {
    if (!user) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        const mod = activeView === 'profile' ? 'dashboard' : activeView;
        apiRequest('/api/dashboard/study-time', {
          method: 'POST',
          body: JSON.stringify({
            module: mod,
            subject: user.major || 'General',
            durationSeconds: 60,
          }),
        }).catch(() => {});
      }
    }, 60000);
    return () => window.clearInterval(interval);
  }, [user, activeView]);

  const navigate = (view: AppView) => {
    setActiveView(view);
    setMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F6F2] dark:bg-[#0F141A]">
        <Loader2 className="w-6 h-6 animate-spin text-[#0F5C5C] dark:text-[#38B2AC]" />
      </div>
    );
  }

  return (
    <ToastProvider>
      {!user ? (
        <AuthView onAuthenticated={(u) => setUser(u)} isDark={isDark} onToggleTheme={toggleTheme} />
      ) : (
        <div className="min-h-screen bg-[#F7F6F2] dark:bg-[#0F141A] text-[#1C1917] dark:text-[#ECEFF4] flex">
          {/* Desktop Sidebar */}
          <aside className="hidden lg:flex lg:flex-col lg:w-60 shrink-0 border-r border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] sticky top-0 h-screen">
            <div className="h-16 px-5 flex items-center border-b border-[#E4E0D8] dark:border-[#283341]">
              <button
                type="button"
                onClick={() => navigate('dashboard')}
                className="font-display text-xl font-medium tracking-tight whitespace-nowrap"
              >
                Lumina Study
              </button>
            </div>

            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const active = activeView === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => navigate(id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#EFECE6] dark:bg-[#1E2733] text-[#0F5C5C] dark:text-[#38B2AC]'
                        : 'text-[#57534E] dark:text-[#9AA5B4] hover:text-[#1C1917] dark:hover:text-white hover:bg-[#F7F6F2] dark:hover:bg-[#1E2733]/50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="p-3 border-t border-[#E4E0D8] dark:border-[#283341]">
              <button
                type="button"
                onClick={() => navigate('profile')}
                className={`w-full flex items-center gap-2.5 p-2 rounded-lg text-left transition-colors ${
                  activeView === 'profile'
                    ? 'bg-[#EFECE6] dark:bg-[#1E2733]'
                    : 'hover:bg-[#F7F6F2] dark:hover:bg-[#1E2733]/50'
                }`}
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.displayName}
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 rounded-full object-cover shrink-0"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-[#EFECE6] dark:bg-[#1E2733] flex items-center justify-center text-xs font-semibold shrink-0">
                    {getInitials(user.displayName)}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{user.displayName}</p>
                  <p className="text-[11px] text-[#57534E] dark:text-[#9AA5B4] truncate">
                    {user.major || 'Profile & Settings'}
                  </p>
                </div>
              </button>
            </div>
          </aside>

          {/* Mobile Drawer */}
          {mobileNavOpen && (
            <div className="fixed inset-0 z-50 lg:hidden flex">
              <div className="fixed inset-0 bg-black/45" onClick={() => setMobileNavOpen(false)} />
              <aside className="relative z-10 w-64 max-w-[82vw] bg-white dark:bg-[#161D26] h-full flex flex-col border-r border-[#E4E0D8] dark:border-[#283341]">
                <div className="h-14 px-4 flex items-center justify-between border-b border-[#E4E0D8] dark:border-[#283341]">
                  <span className="font-display text-lg font-medium">Lumina Study</span>
                  <button
                    type="button"
                    aria-label="Close navigation"
                    onClick={() => setMobileNavOpen(false)}
                    className="p-1.5"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
                  {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => navigate(id)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                        activeView === id
                          ? 'bg-[#EFECE6] dark:bg-[#1E2733] text-[#0F5C5C] dark:text-[#38B2AC]'
                          : 'text-[#57534E] dark:text-[#9AA5B4]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{label}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => navigate('profile')}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      activeView === 'profile'
                        ? 'bg-[#EFECE6] dark:bg-[#1E2733] text-[#0F5C5C] dark:text-[#38B2AC]'
                        : 'text-[#57534E] dark:text-[#9AA5B4]'
                    }`}
                  >
                    <span>Profile & Settings</span>
                  </button>
                </nav>
              </aside>
            </div>
          )}

          {/* Main Column */}
          <div className="flex-1 flex flex-col min-w-0">
            {/* Clean compact top bar */}
            <header className="h-14 lg:h-16 px-4 sm:px-6 lg:px-8 border-b border-[#E4E0D8] dark:border-[#283341] bg-[#F7F6F2]/90 dark:bg-[#0F141A]/90 backdrop-blur-sm sticky top-0 z-30 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  aria-label="Open menu"
                  onClick={() => setMobileNavOpen(true)}
                  className="lg:hidden p-1.5 -ml-1.5"
                >
                  <Menu className="w-5 h-5" />
                </button>
                <span className="text-sm font-medium text-[#57534E] dark:text-[#9AA5B4] truncate">
                  {activeView === 'profile'
                    ? 'Profile & Settings'
                    : NAV_ITEMS.find((n) => n.id === activeView)?.label}
                </span>
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                className="w-9 h-9 flex items-center justify-center rounded-lg border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733] shrink-0"
              >
                {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </header>

            <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1320px] w-full mx-auto">
              {activeView === 'dashboard' && (
                <DashboardView user={user} isDark={isDark} onNavigate={navigate} />
              )}
              {activeView === 'documents' && (
                <DocumentsView
                  onOpenTutorWithDoc={(docId) => {
                    setTutorDocId(docId);
                    navigate('tutor');
                  }}
                  onGenerateCardsFromDoc={(docId) => {
                    setFlashcardDocId(docId);
                    navigate('flashcards');
                  }}
                  onGenerateExamFromDoc={(docId) => {
                    setExamDocId(docId);
                    navigate('exams');
                  }}
                />
              )}
              {activeView === 'tutor' && (
                <TutorView
                  initialDocumentId={tutorDocId}
                  onConsumeInitialDocument={() => setTutorDocId(null)}
                  onOpenVoiceStudio={(docId) => {
                    setVoiceDocId(docId || null);
                    navigate('voice');
                  }}
                  defaultKnowledgeLevel={user.knowledgeLevel}
                />
              )}
              {activeView === 'voice' && (
                <VoiceStudioView
                  initialDocumentId={voiceDocId}
                  defaultKnowledgeLevel={user.knowledgeLevel}
                />
              )}
              {activeView === 'flashcards' && (
                <FlashcardsView
                  initialDocumentId={flashcardDocId}
                  onConsumeInitialDocument={() => setFlashcardDocId(null)}
                  onShareDeckToCommunity={(deckId) => {
                    setShareDeckId(deckId);
                    navigate('community');
                  }}
                />
              )}
              {activeView === 'exams' && (
                <ExamsView
                  initialDocumentId={examDocId}
                  onConsumeInitialDocument={() => setExamDocId(null)}
                  onAskTutor={() => navigate('tutor')}
                />
              )}
              {activeView === 'community' && (
                <CommunityView
                  user={user}
                  initialSharedDeckId={shareDeckId}
                  onConsumeInitialDeck={() => setShareDeckId(null)}
                />
              )}
              {activeView === 'marketplace' && <MarketplaceView user={user} />}
              {activeView === 'profile' && (
                <ProfileView
                  user={user}
                  isDark={isDark}
                  onToggleTheme={toggleTheme}
                  onUserUpdated={(u) => setUser(u)}
                  onLoggedOut={() => {
                    setUser(null);
                    setActiveView('dashboard');
                  }}
                />
              )}
            </main>
          </div>
        </div>
      )}
    </ToastProvider>
  );
}
