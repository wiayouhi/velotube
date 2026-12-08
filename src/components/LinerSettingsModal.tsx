import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search,
  User,
  Play,
  Keyboard,
  Palette,
  Youtube,
  Database,
  Info,
  LogOut,
  X,
  Monitor,
  CheckCircle2,
  Upload,
  Sparkles,
  RefreshCw,
  Globe,
} from 'lucide-react';
import type { AccountSession, AppSettings } from '../types';
import { api } from '../lib/api';

type SettingsTabId =
  | 'account'
  | 'playback'
  | 'shortcuts'
  | 'appearance'
  | 'youtube'
  | 'cache'
  | 'about';

interface LinerSettingsModalProps {
  open: boolean;
  initialTab?: SettingsTabId;
  settings: AppSettings;
  account: AccountSession;
  affinities: { key: string; kind: string; label: string; score: number }[];
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateAccount: (account: AccountSession) => void;
  onSyncedRefresh: () => void;
  onToast: (msg: string) => void;
}

export const LinerSettingsModal: React.FC<LinerSettingsModalProps> = ({
  open,
  initialTab = 'account',
  settings,
  account,
  affinities,
  onClose,
  onUpdateSettings,
  onUpdateAccount,
  onSyncedRefresh,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');

  React.useEffect(() => {
    if (open) setActiveTab(initialTab);
  }, [open, initialTab]);

  // Account auth / edit state
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [emailInput, setEmailInput] = useState(account.email || '');
  const [passwordInput, setPasswordInput] = useState('');
  const [nameInput, setNameInput] = useState(account.name !== 'Guest' ? account.name : '');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  if (!open) return null;

  const sections: { group: string; items: { id: SettingsTabId; label: string; icon: React.ReactNode }[] }[] = [
    {
      group: 'Account',
      items: [{ id: 'account', label: 'Account', icon: <User className="h-4 w-4" /> }],
    },
    {
      group: 'Player',
      items: [
        { id: 'playback', label: 'Playback', icon: <Play className="h-4 w-4" /> },
        { id: 'shortcuts', label: 'Shortcuts', icon: <Keyboard className="h-4 w-4" /> },
      ],
    },
    {
      group: 'Interface',
      items: [{ id: 'appearance', label: 'Appearance', icon: <Palette className="h-4 w-4" /> }],
    },
    {
      group: 'Integrations',
      items: [{ id: 'youtube', label: 'YouTube', icon: <Youtube className="h-4 w-4" /> }],
    },
    {
      group: 'Application',
      items: [
        { id: 'cache', label: 'Cache & Storage', icon: <Database className="h-4 w-4" /> },
        { id: 'about', label: 'About', icon: <Info className="h-4 w-4" /> },
      ],
    },
  ];

  const handleLocalAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res =
        authMode === 'register'
          ? await api.registerLocal(emailInput, passwordInput, nameInput)
          : await api.loginLocal(emailInput, passwordInput);
      onUpdateAccount(res.account);
      setPasswordInput('');
      setStatusMsg(authMode === 'register' ? 'Account created and signed in!' : 'Signed in successfully!');
      onToast(`Signed in as ${res.account.name}`);
      onSyncedRefresh();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleBrowserSync = async (browser: 'firefox' | 'edge' | 'chrome') => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await api.browserSync(browser);
      onUpdateAccount(res.account);
      setStatusMsg(res.message);
      onSyncedRefresh();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAccountSync = async () => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await api.syncAccount();
      onUpdateAccount(res.account);
      const s = res.synced as any;
      if (typeof s.importedSubs === 'number') {
        setStatusMsg(
          `Synced Google: ${s.importedSubs} subscriptions, ${s.importedPlaylists || 0} playlists, ${s.importedLikes || 0} liked videos.`
        );
      } else {
        setStatusMsg(`Sync complete: ${s.historyCount || 0} history items and ${s.subsCount || 0} subscriptions.`);
      }
      onSyncedRefresh();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCookieFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const text = await file.text();
      const res = await api.saveYouTubeCookies(text);
      onUpdateAccount(res.account);
      setStatusMsg(`YouTube session connected: ${res.synced.historyCount} history items and ${res.synced.subsCount} subscriptions imported.`);
      onSyncedRefresh();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    const res = await api.logoutAccount();
    onUpdateAccount(res.account);
    setStatusMsg('Signed out.');
    onSyncedRefresh();
  };

  const isSignedIn = account.mode !== 'guest';

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-6"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 16 }}
          transition={{ type: 'spring', stiffness: 380, damping: 32 }}
          onClick={(e) => e.stopPropagation()}
          className="m3-dialog flex h-[90vh] w-full max-w-4xl overflow-hidden rounded-t-[28px] sm:h-[min(680px,90vh)] sm:rounded-[28px]"
        >
          {/* Left M3 Navigation Rail / Sidebar */}
          <aside className="hidden w-60 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--md-surface-container-low)] p-3 sm:flex">
            <div className="glass-pill mb-3 flex items-center gap-2 rounded-xl px-3 py-2">
              <Search className="h-3.5 w-3.5 text-[var(--ink-secondary)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search settings..."
                className="w-full bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] outline-none"
              />
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto pr-1">
              {sections.map((sec) => {
                const visibleItems = sec.items.filter((i) =>
                  i.label.toLowerCase().includes(searchQuery.toLowerCase())
                );
                if (visibleItems.length === 0) return null;
                return (
                  <div key={sec.group}>
                    <p className="mb-1.5 px-2.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                      {sec.group}
                    </p>
                    <div className="space-y-0.5">
                      {visibleItems.map((item) => {
                        const active = activeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setActiveTab(item.id)}
                            className={`flex w-full items-center gap-2.5 rounded-full px-3.5 py-2.5 text-left text-xs font-semibold transition-colors ${
                              active
                                ? 'm3-active-pill'
                                : 'text-[var(--ink-secondary)] hover:bg-white/5 hover:text-[var(--ink-primary)]'
                            }`}
                          >
                            <span className={active ? 'text-[var(--accent-lilac)]' : ''}>{item.icon}</span>
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Bottom Account Strip (matching Screenshot 2) */}
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
              <button
                type="button"
                onClick={() => setActiveTab('account')}
                className="flex min-w-0 items-center gap-2.5 text-left"
              >
                <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-xs font-bold">
                  {account.avatar ? (
                    <img src={account.avatar} alt={account.name} className="h-full w-full rounded-xl object-cover" />
                  ) : (
                    account.name.charAt(0).toUpperCase()
                  )}
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#121218] ${
                      isSignedIn ? 'bg-emerald-400' : 'bg-zinc-500'
                    }`}
                  />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[var(--ink-primary)]">{account.name}</p>
                  <p className="truncate text-[11px] text-[var(--ink-secondary)]">{account.handle}</p>
                </div>
              </button>
              {isSignedIn && (
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign out"
                  className="rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-white/10 hover:text-[var(--ink-primary)]"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </div>
          </aside>

          {/* Right Detail Pane */}
          <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-5 sm:p-7">
            {/* Mobile Tab Bar */}
            <div className="mb-4 flex items-center justify-between gap-2 sm:hidden">
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                {(['account', 'playback', 'appearance', 'youtube', 'cache'] as SettingsTabId[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setActiveTab(t)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${
                      activeTab === t ? 'bg-[var(--accent-lilac)] text-[var(--accent-lilac-ink)]' : 'glass-pill'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <button type="button" onClick={onClose} className="rounded-xl p-1.5 hover:bg-white/10">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="hidden justify-end sm:flex">
              <button
                type="button"
                onClick={onClose}
                aria-label="Close settings"
                className="rounded-xl p-1.5 text-[var(--ink-secondary)] hover:bg-white/10 hover:text-[var(--ink-primary)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* ACCOUNT TAB (Screenshot 2 layout!) */}
            {activeTab === 'account' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold tracking-[-0.02em]">Account</h2>
                  <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                    Manage your VeloTube profile and see which session is active.
                  </p>
                </div>

                {/* Profile Header */}
                <div className="flex items-center gap-4">
                  <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-[var(--border-hairline)] bg-white/8 text-xl font-bold">
                    {account.avatar ? (
                      <img src={account.avatar} alt={account.name} className="h-full w-full rounded-2xl object-cover" />
                    ) : (
                      account.name.charAt(0).toUpperCase()
                    )}
                    <span
                      className={`absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-[#121218] ${
                        isSignedIn ? 'bg-emerald-400' : 'bg-zinc-500'
                      }`}
                    />
                  </div>
                  <div>
                    <p className="text-lg font-bold">{account.name}</p>
                    <p className="text-xs text-[var(--ink-secondary)]">
                      {account.handle} •{' '}
                      {account.mode === 'youtube_cookies'
                        ? 'YouTube session connected'
                        : account.mode === 'google_oauth'
                        ? 'Connected account'
                        : account.mode === 'local_account'
                        ? 'VeloTube Account'
                        : 'Guest mode'}
                    </p>
                  </div>
                </div>

                {/* Account session */}
                <div className="glass-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
                  <div>
                    <p className="text-sm font-semibold">Active session mode</p>
                    <p className="text-xs text-[var(--ink-secondary)]">
                      Guest data and account data stay separate on this device.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await api.switchGuest();
                      onUpdateAccount(res.account);
                      onSyncedRefresh();
                      setStatusMsg('Switched to Guest mode.');
                    }}
                    className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
                      account.mode === 'guest'
                        ? 'bg-[var(--accent-lilac)] text-[var(--accent-lilac-ink)]'
                        : 'glass-pill hover:border-[var(--border-specular)]'
                    }`}
                  >
                    Guest
                  </button>
                </div>

                {account.mode === 'guest' ? (
                  <form onSubmit={handleLocalAuth} className="glass-surface space-y-3 rounded-2xl p-4">
                    <div>
                      <h3 className="text-sm font-semibold">VeloTube account</h3>
                      <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                        Keep your history, likes, subscriptions, and playlists separate from Guest.
                      </p>
                    </div>
                    {account.envGoogleConfigured ? (
                      <a
                        href="/api/auth/google/start"
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-[#202124] transition-colors hover:bg-white/90"
                      >
                        <Globe className="h-4 w-4" />
                        Continue with Google
                      </a>
                    ) : (
                      <p className="rounded-xl border border-amber-400/20 bg-amber-400/5 px-3 py-2.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
                        Google sign-in needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, APP_URL, and GOOGLE_REDIRECT_URI in the server .env file.
                      </p>
                    )}
                    <div className="flex items-center gap-3 text-[11px] text-[var(--ink-secondary)] before:h-px before:flex-1 before:bg-[var(--border-hairline)] after:h-px after:flex-1 after:bg-[var(--border-hairline)]">
                      Or use a VeloTube account
                    </div>
                    <div className="glass-pill inline-flex rounded-xl p-1">
                      {(['login', 'register'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={authMode === mode}
                          onClick={() => setAuthMode(mode)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${
                            authMode === mode ? 'bg-[var(--accent-lilac)] text-[var(--accent-lilac-ink)]' : 'text-[var(--ink-secondary)]'
                          }`}
                        >
                          {mode === 'login' ? 'Sign in' : 'Create account'}
                        </button>
                      ))}
                    </div>
                    {authMode === 'register' && (
                      <input
                        type="text"
                        autoComplete="name"
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        placeholder="Name"
                        required
                        className="glass-pill w-full rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[var(--accent-lilac)]"
                      />
                    )}
                    <input
                      type="email"
                      autoComplete="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="Email address"
                      required
                      className="glass-pill w-full rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[var(--accent-lilac)]"
                    />
                    <input
                      type="password"
                      autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="Password"
                      minLength={4}
                      required
                      className="glass-pill w-full rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[var(--accent-lilac)]"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full rounded-xl bg-[var(--accent-lilac)] px-4 py-2.5 text-sm font-bold text-[var(--accent-lilac-ink)] transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {busy ? 'Please wait…' : authMode === 'register' ? 'Create account' : 'Sign in'}
                    </button>
                  </form>
                ) : (
                  <div className="glass-surface space-y-4 rounded-[24px] p-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="min-w-0">
                        <p className="text-xs text-[var(--ink-secondary)]">Email</p>
                        <p className="mt-1 truncate text-sm font-medium">{account.email || 'Not set'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-[var(--ink-secondary)]">YouTube session</p>
                        <p className="mt-1 text-sm font-medium">
                          {account.hasCookies
                            ? 'Cookies connected (Full YouTube Sync)'
                            : account.mode === 'google_oauth'
                            ? 'Google OAuth connected'
                            : 'Local account'}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-3">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleAccountSync}
                        className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-lilac)] px-4 py-2 text-xs font-bold text-[var(--accent-lilac-ink)] shadow-sm transition-transform active:scale-95 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                        <span>Sync subscriptions, likes & feed</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('youtube')}
                        className="m3-tonal-pill rounded-full px-4 py-2 text-xs font-semibold hover:border-[var(--accent-lilac)]"
                      >
                        Connect browser cookies
                      </button>
                    </div>
                  </div>
                )}

                {isSignedIn && (
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="text-xs font-semibold text-red-400 hover:underline"
                    >
                      Sign out of current account
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* PLAYBACK TAB */}
            {activeTab === 'playback' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-bold tracking-[-0.02em]">Playback</h2>
                  <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                    Configure Auto quality, background audio, and SponsorBlock skipping.
                  </p>
                </div>

                <div className="glass-surface divide-y divide-[var(--border-hairline)] rounded-2xl">
                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <p className="text-sm font-semibold">Preferred quality</p>
                      <p className="text-xs text-[var(--ink-secondary)]">
                        Auto adapts to your connection so audio never stutters
                      </p>
                    </div>
                    <select
                      value={settings.defaultQuality}
                      onChange={(e) => onUpdateSettings({ defaultQuality: e.target.value })}
                      className="glass-pill rounded-xl px-3 py-1.5 text-xs font-semibold outline-none"
                    >
                      <option value="auto">Auto (Recommended)</option>
                      <option value="2160">2160p (4K)</option>
                      <option value="1440">1440p (2K)</option>
                      <option value="1080">1080p HD</option>
                      <option value="720">720p</option>
                      <option value="480">480p</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <p className="text-sm font-semibold">Background audio play</p>
                      <p className="text-xs text-[var(--ink-secondary)]">
                        Keep music & audio playing smoothly when switching browser tabs
                      </p>
                    </div>
                    <TogglePill
                      checked={settings.backgroundPlay}
                      onChange={(v) => onUpdateSettings({ backgroundPlay: v })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <p className="text-sm font-semibold">SponsorBlock auto-skip</p>
                      <p className="text-xs text-[var(--ink-secondary)]">
                        Skip sponsor segments, intros, and self-promotions automatically
                      </p>
                    </div>
                    <TogglePill
                      checked={settings.sponsorBlock}
                      onChange={(v) => onUpdateSettings({ sponsorBlock: v })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <p className="text-sm font-semibold">Autoplay next track</p>
                      <p className="text-xs text-[var(--ink-secondary)]">
                        Automatically play the next song or video in queue
                      </p>
                    </div>
                    <TogglePill
                      checked={settings.autoplay}
                      onChange={(v) => onUpdateSettings({ autoplay: v })}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* SHORTCUTS TAB */}
            {activeTab === 'shortcuts' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-xl font-bold tracking-[-0.02em]">Keyboard shortcuts</h2>
                  <p className="mt-1 text-xs text-[var(--ink-secondary)]">Fast controls across the player and search.</p>
                </div>
                <div className="glass-surface divide-y divide-[var(--border-hairline)] rounded-2xl text-xs">
                  {[
                    ['Space / K', 'Play or pause'],
                    ['J / L', 'Seek backward / forward 10 seconds'],
                    ['Left / Right Arrow', 'Seek backward / forward 5 seconds'],
                    ['Up / Down Arrow', 'Volume up / down'],
                    ['M', 'Mute / Unmute'],
                    ['F / T / I', 'Fullscreen / Theater mode / Bottom dock'],
                    ['C', 'Toggle subtitles (CC)'],
                    ['N', 'Next video or song in queue'],
                    ['/', 'Focus search bar'],
                  ].map(([key, desc]) => (
                    <div key={key} className="flex items-center justify-between px-4 py-3">
                      <span className="text-[var(--ink-secondary)]">{desc}</span>
                      <kbd className="font-mono-num glass-pill rounded-lg px-2.5 py-1 font-semibold">{key}</kbd>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* APPEARANCE TAB */}
            {activeTab === 'appearance' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-bold tracking-[-0.02em]">Appearance</h2>
                  <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                    Customize Glass theme, ambient cinema glow, and history privacy.
                  </p>
                </div>

                <div className="glass-surface divide-y divide-[var(--border-hairline)] rounded-2xl">
                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <p className="text-sm font-semibold">Theme</p>
                      <p className="text-xs text-[var(--ink-secondary)]">Switch between Dark Glass and Frost Light</p>
                    </div>
                    <div className="glass-pill flex rounded-xl p-0.5">
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ theme: 'dark' })}
                        className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                          settings.theme === 'dark' ? 'bg-[var(--accent-lilac)] text-[var(--accent-lilac-ink)]' : ''
                        }`}
                      >
                        Dark
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ theme: 'light' })}
                        className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                          settings.theme === 'light' ? 'bg-[var(--accent-lilac)] text-[var(--accent-lilac-ink)]' : ''
                        }`}
                      >
                        Light
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <p className="text-sm font-semibold">Accent color</p>
                      <p className="text-xs text-[var(--ink-secondary)]">Customize active highlights & buttons</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {[
                        { id: 'crimson', hex: '#ff3b4e' },
                        { id: 'sky', hex: '#38bdf8' },
                        { id: 'emerald', hex: '#10b981' },
                        { id: 'amber', hex: '#f59e0b' },
                        { id: 'violet', hex: '#a78bfa' },
                        { id: 'rose', hex: '#fb7185' },
                      ].map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onUpdateSettings({ accentColor: c.id })}
                          aria-label={`Accent ${c.id}`}
                          className={`h-6 w-6 rounded-full transition-transform hover:scale-110 ${
                            settings.accentColor === c.id ? 'ring-2 ring-white ring-offset-2 ring-offset-[#12141a]' : ''
                          }`}
                          style={{ backgroundColor: c.hex }}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <p className="text-sm font-semibold">Ambient cinema glow</p>
                      <p className="text-xs text-[var(--ink-secondary)]">Sample video colors behind the stage</p>
                    </div>
                    <TogglePill
                      checked={settings.ambientMode}
                      onChange={(v) => onUpdateSettings({ ambientMode: v })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <p className="text-sm font-semibold">Pause watch history</p>
                      <p className="text-xs text-[var(--ink-secondary)]">Stop recording watched videos</p>
                    </div>
                    <TogglePill
                      checked={settings.pauseHistory}
                      onChange={(v) => onUpdateSettings({ pauseHistory: v })}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* YOUTUBE & GOOGLE INTEGRATIONS TAB */}
            {activeTab === 'youtube' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-bold tracking-[-0.02em]">YouTube connection</h2>
                  <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                    Connect an existing YouTube browser session. Available watch history and subscriptions can be imported; likes are managed locally in VeloTube.
                  </p>
                </div>

                {/* 1-Click Browser Connect */}
                <div className="glass-surface space-y-3 rounded-2xl p-4">
                  <h3 className="text-sm font-semibold">1-Click Browser Connect</h3>
                  <p className="text-xs text-[var(--ink-secondary)]">
                    Reads your YouTube session directly via yt-dlp. Firefox works while open; Chrome/Edge require closing the browser first on Windows.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(['firefox', 'edge', 'chrome'] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        disabled={busy}
                        onClick={() => handleBrowserSync(b)}
                        className="glass-pill inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold capitalize hover:border-[var(--accent-lilac)] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                        <span>Connect {b}</span>
                      </button>
                    ))}
                  </div>

                  <div className="border-t border-[var(--border-hairline)] pt-3">
                    <label className="glass-pill inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold hover:border-[var(--accent-lilac)]">
                      <Upload className="h-3.5 w-3.5 text-[var(--accent-lilac)]" />
                      <span>Upload cookies.txt file</span>
                      <input type="file" accept=".txt" onChange={handleCookieFileUpload} className="hidden" />
                    </label>
                    {account.hasCookies && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleAccountSync}
                        className="glass-pill ml-2 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold hover:border-[var(--accent-lilac)] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                        Sync now
                      </button>
                    )}
                  </div>
                </div>

                {/* Learned Taste Preview */}
                <div className="glass-surface space-y-2.5 rounded-2xl p-4">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-[var(--accent-lilac)]" />
                    <h3 className="text-sm font-semibold">Active Feed Learning Profile</h3>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {affinities.length === 0 ? (
                      <p className="text-xs text-[var(--ink-secondary)]">Watch or search videos to train your feed.</p>
                    ) : (
                      affinities.map((a) => (
                        <span key={a.key} className="glass-pill rounded-full px-2.5 py-1 text-xs">
                          {a.label} <span className="font-mono-num text-[var(--accent-lilac)]">+{a.score.toFixed(0)}</span>
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* CACHE & STORAGE TAB */}
            {activeTab === 'cache' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-xl font-bold tracking-[-0.02em]">Cache & Storage</h2>
                  <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                    Clear cached feed lists & stream URLs without deleting your watch history or playlists.
                  </p>
                </div>
                <div className="glass-surface flex items-center justify-between rounded-2xl p-4">
                  <div>
                    <p className="text-sm font-semibold">Feed & stream cache</p>
                    <p className="text-xs text-[var(--ink-secondary)]">Forces fresh fetch from Innertube & yt-dlp</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.clearCache();
                      onSyncedRefresh();
                      setStatusMsg('Cache cleared and feeds refreshed.');
                    }}
                    className="glass-pill rounded-xl px-4 py-2 text-xs font-semibold hover:border-[var(--accent-lilac)]"
                  >
                    Clear cache
                  </button>
                </div>
              </div>
            )}

            {/* ABOUT TAB */}
            {activeTab === 'about' && (
              <div className="space-y-4">
                <h2 className="text-xl font-bold tracking-[-0.02em]">About VeloTube</h2>
                <div className="glass-surface space-y-2 rounded-2xl p-4 text-xs text-[var(--ink-secondary)]">
                  <p className="text-sm font-semibold text-[var(--ink-primary)]">VeloTube Material Design 3</p>
                  <p>Multi-engine ad-free streaming architecture combining YouTube Innertube + yt-dlp + FFmpeg + local SQLite.</p>
                  <p>Audio Master Clock ensures zero-stutter background playback across browser tabs.</p>
                </div>
              </div>
            )}

            {statusMsg && (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{statusMsg}</span>
              </div>
            )}
            {errorMsg && (
              <div className="mt-4 rounded-xl border border-red-400/35 bg-red-500/15 px-3 py-2 text-xs text-red-200">
                {errorMsg}
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

const TogglePill: React.FC<{ checked: boolean; onChange: (val: boolean) => void }> = ({
  checked,
  onChange,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-8 w-[52px] shrink-0 items-center rounded-full border-2 transition-colors duration-200 ${
      checked
        ? 'border-transparent bg-[var(--md-sys-color-primary)]'
        : 'border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface-container-highest)]'
    }`}
  >
    <span
      className={`flex items-center justify-center rounded-full transition-all duration-200 ${
        checked
          ? 'h-6 w-6 translate-x-6 bg-[var(--md-sys-color-on-primary)] text-[var(--md-sys-color-primary)]'
          : 'h-4 w-4 translate-x-1.5 bg-[var(--md-sys-color-outline)]'
      }`}
    >
      {checked && (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-current">
          <path d="M6.2 11.4L2.8 8l1.1-1.1 2.3 2.3 5.9-5.9L13.2 4.4z" />
        </svg>
      )}
    </span>
  </button>
);
