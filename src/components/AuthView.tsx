import React, { useState } from 'react';
import { Eye, EyeOff, Moon, Sun, ArrowRight, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { ASSETS } from '../lib/assets.ts';
import type { User } from '../lib/types.ts';

interface AuthViewProps {
  onAuthenticated: (user: User) => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

type AuthMode = 'login' | 'register' | 'forgot';

export function AuthView({ onAuthenticated, isDark, onToggleTheme }: AuthViewProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [university, setUniversity] = useState('');
  const [major, setMajor] = useState('');
  const [studyYear, setStudyYear] = useState('');
  const [knowledgeLevel, setKnowledgeLevel] = useState<'foundational' | 'undergraduate' | 'graduate'>('undergraduate');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setInfoMessage('');
    setBusy(true);

    try {
      if (mode === 'login') {
        const res = await apiRequest<{ user: User }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        onAuthenticated(res.user);
      } else if (mode === 'register') {
        const res = await apiRequest<{ user: User }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            displayName,
            university,
            major,
            studyYear,
            knowledgeLevel,
          }),
        });
        onAuthenticated(res.user);
      } else {
        const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setInfoMessage(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F6F2] dark:bg-[#0F141A] text-[#1C1917] dark:text-[#ECEFF4] flex flex-col">
      {/* Clean 3-zone top bar */}
      <header className="flex items-center justify-between gap-8 px-6 lg:px-10 h-16 border-b border-[#E4E0D8] dark:border-[#283341]">
        <span className="font-display text-xl font-medium tracking-tight whitespace-nowrap shrink-0">
          Lumina Study
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm text-[#57534E] dark:text-[#9AA5B4]">
          <span className="whitespace-nowrap shrink-0">Document Analysis</span>
          <span className="whitespace-nowrap shrink-0">Voice Tutor</span>
          <span className="whitespace-nowrap shrink-0">Flashcards & Exams</span>
          <span className="whitespace-nowrap shrink-0">Tutors & Groups</span>
        </nav>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="w-10 h-10 flex items-center justify-center rounded-lg border border-[#E4E0D8] dark:border-[#283341] hover:bg-[#EFECE6] dark:hover:bg-[#1E2733] transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Left editorial showcase */}
        <section className="hidden lg:flex lg:col-span-7 flex-col justify-between relative overflow-hidden bg-[#161D26]">
          <img
            src={ASSETS.heroStudio}
            alt="Sunlit university library desk with open notebook and clothbound book"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0F141A]/90 via-[#0F141A]/45 to-[#0F141A]/20" />
          <div className="relative z-10 p-12 flex flex-col justify-end h-full max-w-2xl">
            <h1 className="font-display text-4xl xl:text-5xl font-medium text-white leading-[1.12] tracking-tight mb-5">
              One quiet workspace for deep university study.
            </h1>
            <p className="text-base text-white/85 leading-relaxed mb-8 max-w-xl">
              Upload dense lecture PDFs, ask questions by text or live voice with exact page citations, review SM-2 flashcards, take graded exams, and learn alongside peers and verified tutors.
            </p>
            <div className="grid grid-cols-3 gap-6 pt-6 border-t border-white/20 text-white/90">
              <div>
                <p className="text-sm font-semibold">Page-cited AI</p>
                <p className="text-xs text-white/70 mt-1">Summaries, formulas, and tutor replies linked to source pages.</p>
              </div>
              <div>
                <p className="text-sm font-semibold">Live voice & TTS</p>
                <p className="text-xs text-white/70 mt-1">Real-time spoken tutoring with transcripts and speed control.</p>
              </div>
              <div>
                <p className="text-sm font-semibold">Real community</p>
                <p className="text-xs text-white/70 mt-1">Shared decks, study groups, and verified human tutors.</p>
              </div>
            </div>
          </div>
        </section>

        {/* Right authentication form */}
        <section className="lg:col-span-5 flex items-center justify-center p-6 sm:p-10 lg:p-12">
          <div className="w-full max-w-md">
            <div className="mb-7">
              <h2 className="font-display text-3xl font-medium tracking-tight">
                {mode === 'login' && 'Sign in'}
                {mode === 'register' && 'Create your student account'}
                {mode === 'forgot' && 'Reset your password'}
              </h2>
              <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1.5">
                {mode === 'login' && 'Continue where you left off across your courses and documents.'}
                {mode === 'register' && 'Set up your academic profile so explanations match your level.'}
                {mode === 'forgot' && 'Enter your email address to request a password recovery link.'}
              </p>
            </div>

            {mode !== 'forgot' && (
              <div className="flex items-center gap-1 p-1 bg-[#EFECE6] dark:bg-[#1E2733] rounded-lg mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                    setInfoMessage('');
                  }}
                  className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-white dark:bg-[#161D26] text-[#1C1917] dark:text-[#ECEFF4] shadow-sm'
                      : 'text-[#57534E] dark:text-[#9AA5B4] hover:text-[#1C1917] dark:hover:text-white'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError('');
                    setInfoMessage('');
                  }}
                  className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mode === 'register'
                      ? 'bg-white dark:bg-[#161D26] text-[#1C1917] dark:text-[#ECEFF4] shadow-sm'
                      : 'text-[#57534E] dark:text-[#9AA5B4] hover:text-[#1C1917] dark:hover:text-white'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1.5">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Ada Lovelace"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] focus:border-[#0F5C5C] dark:focus:border-[#38B2AC] outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1.5">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="student@university.edu"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] focus:border-[#0F5C5C] dark:focus:border-[#38B2AC] outline-none"
                />
              </div>

              {mode !== 'forgot' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4]">
                      Password
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setError('');
                          setInfoMessage('');
                        }}
                        className="text-xs text-[#0F5C5C] dark:text-[#38B2AC] hover:underline"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={mode === 'register' ? 8 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter your password'}
                      className="w-full px-3.5 py-2.5 pr-11 text-sm rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] focus:border-[#0F5C5C] dark:focus:border-[#38B2AC] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#57534E] dark:text-[#9AA5B4]"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {mode === 'register' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1.5">
                      University (Optional)
                    </label>
                    <input
                      type="text"
                      value={university}
                      onChange={(e) => setUniversity(e.target.value)}
                      placeholder="University name"
                      className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1.5">
                      Major / Program
                    </label>
                    <input
                      type="text"
                      value={major}
                      onChange={(e) => setMajor(e.target.value)}
                      placeholder="e.g. Computer Science"
                      className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1.5">
                      Year of Study
                    </label>
                    <input
                      type="text"
                      value={studyYear}
                      onChange={(e) => setStudyYear(e.target.value)}
                      placeholder="e.g. Year 2"
                      className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] mb-1.5">
                      Explanation Level
                    </label>
                    <select
                      value={knowledgeLevel}
                      onChange={(e) =>
                        setKnowledgeLevel(e.target.value as 'foundational' | 'undergraduate' | 'graduate')
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-[#161D26] border border-[#E4E0D8] dark:border-[#283341] outline-none"
                    >
                      <option value="foundational">Foundational</option>
                      <option value="undergraduate">Undergraduate</option>
                      <option value="graduate">Graduate / Research</option>
                    </select>
                  </div>
                </div>
              )}

              {error && (
                <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-xs">
                  {error}
                </div>
              )}

              {infoMessage && (
                <div className="p-3 rounded-lg border border-[#0F5C5C]/25 dark:border-[#38B2AC]/30 bg-[#0F5C5C]/5 dark:bg-[#38B2AC]/10 text-[#1C1917] dark:text-[#ECEFF4] text-xs flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#0F5C5C] dark:text-[#38B2AC] shrink-0 mt-0.5" />
                  <span>{infoMessage}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#0F5C5C] hover:bg-[#0B4646] dark:bg-[#38B2AC] dark:hover:bg-[#4FD1C5] text-white dark:text-[#0F141A] text-sm font-medium transition-colors disabled:opacity-60"
              >
                <span>
                  {busy
                    ? 'Please wait…'
                    : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                    ? 'Create Account'
                    : 'Request Reset Link'}
                </span>
                {!busy && <ArrowRight className="w-4 h-4" />}
              </button>

              {mode === 'forgot' && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                    setInfoMessage('');
                  }}
                  className="w-full py-2 text-xs font-medium text-[#57534E] dark:text-[#9AA5B4] hover:text-[#1C1917] dark:hover:text-white"
                >
                  Back to sign in
                </button>
              )}
            </form>

            <p className="text-xs text-[#57534E] dark:text-[#9AA5B4] mt-6 leading-relaxed">
              Your session stays active across refreshes using secure server-verified cookies. Passwords are salted and hashed with scrypt on the server.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
