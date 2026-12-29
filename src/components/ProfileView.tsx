import React, { useRef, useState } from 'react';
import { Camera, LogOut, Moon, Sun, Loader2 } from 'lucide-react';
import { apiRequest, getInitials } from '../lib/api.ts';
import type { User } from '../lib/types.ts';
import { useToast } from './Toast.tsx';

interface ProfileViewProps {
  user: User;
  isDark: boolean;
  onToggleTheme: () => void;
  onUserUpdated: (user: User) => void;
  onLoggedOut: () => void;
}

export function ProfileView({
  user,
  isDark,
  onToggleTheme,
  onUserUpdated,
  onLoggedOut,
}: ProfileViewProps) {
  const { notify } = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [university, setUniversity] = useState(user.university);
  const [major, setMajor] = useState(user.major);
  const [studyYear, setStudyYear] = useState(user.studyYear);
  const [knowledgeLevel, setKnowledgeLevel] = useState(user.knowledgeLevel);
  const [bio, setBio] = useState(user.bio);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPw, setChangingPw] = useState(false);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ user: User }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ displayName, university, major, studyYear, knowledgeLevel, bio }),
      });
      onUserUpdated(res.user);
      notify('Profile updated.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarChange = async (file: File) => {
    setUploadingAvatar(true);
    try {
      const form = new FormData();
      form.append('avatar', file);
      const res = await apiRequest<{ user: User }>('/api/auth/avatar', {
        method: 'POST',
        body: form,
      });
      onUserUpdated(res.user);
      notify('Profile picture updated.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not upload avatar.', 'error');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (changingPw) return;
    setChangingPw(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      notify('Password updated and other sessions signed out.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not change password.', 'error');
    } finally {
      setChangingPw(false);
    }
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    onLoggedOut();
  };

  return (
    <div className="space-y-8 max-w-2xl">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight">Profile & Settings</h1>
        <p className="text-sm text-[#57534E] dark:text-[#9AA5B4] mt-1">
          Manage your academic background, explanation level, appearance, and security.
        </p>
      </div>

      {/* Avatar + Appearance */}
      <section className="p-6 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="relative">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.displayName}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-full object-cover border border-[#E4E0D8] dark:border-[#283341]"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-[#EFECE6] dark:bg-[#1E2733] flex items-center justify-center text-lg font-semibold">
                {getInitials(user.displayName)}
              </div>
            )}
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              aria-label="Upload profile picture"
              className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] flex items-center justify-center shadow-sm"
            >
              {uploadingAvatar ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleAvatarChange(f);
                e.target.value = '';
              }}
            />
          </div>
          <div>
            <p className="text-base font-semibold">{user.displayName}</p>
            <p className="text-xs text-[#57534E] dark:text-[#9AA5B4]">{user.email}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-xs font-medium"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {isDark ? 'Light Mode' : 'Dark Mode'}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-xs font-medium hover:text-red-600 dark:hover:text-red-400"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </section>

      {/* Academic Info */}
      <form
        onSubmit={handleSaveProfile}
        className="p-6 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-4"
      >
        <h2 className="text-sm font-semibold">Academic Information</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">Full Name</label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">University</label>
            <input
              type="text"
              value={university}
              onChange={(e) => setUniversity(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">Major / Department</label>
            <input
              type="text"
              value={major}
              onChange={(e) => setMajor(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">Year of Study</label>
            <input
              type="text"
              value={studyYear}
              onChange={(e) => setStudyYear(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">
            Default AI Explanation Level
          </label>
          <select
            value={knowledgeLevel}
            onChange={(e) => setKnowledgeLevel(e.target.value as typeof knowledgeLevel)}
            className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341]"
          >
            <option value="foundational">Foundational</option>
            <option value="undergraduate">Undergraduate</option>
            <option value="graduate">Graduate / Research</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-[#57534E] dark:text-[#9AA5B4] mb-1">Short Bio</label>
          <textarea
            rows={3}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-[#0F5C5C] dark:bg-[#38B2AC] text-white dark:text-[#0F141A] text-sm font-medium disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save Profile'}
        </button>
      </form>

      {/* Password Update */}
      <form
        onSubmit={handleChangePassword}
        className="p-6 rounded-xl border border-[#E4E0D8] dark:border-[#283341] bg-white dark:bg-[#161D26] space-y-4"
      >
        <h2 className="text-sm font-semibold">Change Password</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <input
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Current password"
            className="px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
          />
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (8+ chars)"
            className="px-3 py-2 text-sm rounded-lg bg-[#F7F6F2] dark:bg-[#0F141A] border border-[#E4E0D8] dark:border-[#283341] outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={changingPw}
          className="px-4 py-2 rounded-lg border border-[#E4E0D8] dark:border-[#283341] text-sm font-medium hover:bg-[#EFECE6] dark:hover:bg-[#1E2733] disabled:opacity-60"
        >
          {changingPw ? 'Updating…' : 'Update Password'}
        </button>
      </form>
    </div>
  );
}
