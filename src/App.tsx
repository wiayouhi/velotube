import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig, motion, AnimatePresence } from 'framer-motion';
import {
  Menu,
  Search,
  Home,
  Flame,
  Tv,
  Radio,
  Music2,
  History,
  Clock,
  ListVideo,
  ThumbsUp,
  Download,
  Settings,
  Sun,
  Moon,
  RefreshCw,
  X,
  ListMusic,
  Play,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  LogIn,
  Palette,
  Check,
  ArrowLeft,
} from 'lucide-react';
import type {
  AccountSession,
  AppSettings,
  DownloadItem,
  MusicShelf,
  Playlist,
  SubscriptionItem,
  VideoDetails,
  VideoItem,
} from './types';
import { api } from './lib/api';
import { getInitialsColor, parseYouTubeInput } from './lib/format';
import { VideoCard } from './components/VideoCard';
import { WatchView } from './components/WatchView';
import { ShortsView } from './components/ShortsView';
import { ChannelView } from './components/ChannelView';
import { LinerSettingsModal } from './components/LinerSettingsModal';
import {
  DownloadsView,
  HistoryView,
  LikedView,
  PlaylistPickerModal,
  PlaylistsView,
  SubscriptionsView,
} from './components/LibraryViews';

type PageRoute =
  | { name: 'home'; cat?: string }
  | { name: 'shorts'; shortId?: string }
  | { name: 'subscriptions' }
  | { name: 'search'; query: string }
  | { name: 'watch'; videoId: string }
  | { name: 'channel'; ref: string; title?: string }
  | { name: 'history' }
  | { name: 'playlists'; playlistId: string }
  | { name: 'liked' }
  | { name: 'downloads' };

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'music', label: 'Music' },
  { id: 'trending', label: 'Trending' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'tech', label: 'Tech & Code' },
  { id: 'thai', label: 'Thai' },
  { id: 'podcasts', label: 'Podcasts' },
  { id: 'science', label: 'Science' },
  { id: 'design', label: 'Design' },
  { id: 'news', label: 'News' },
  { id: 'sports', label: 'Sports' },
];

const ACCENT_SWATCHES = [
  { id: 'violet', label: 'Baseline M3', hex: '#6750A4' },
  { id: 'crimson', label: 'Crimson', hex: '#B3261E' },
  { id: 'sky', label: 'Ocean Blue', hex: '#0061A4' },
  { id: 'emerald', label: 'Forest', hex: '#006E2C' },
  { id: 'amber', label: 'Amber Gold', hex: '#825500' },
  { id: 'rose', label: 'Rose M3', hex: '#984061' },
];

function parseLocationToRoute(): PageRoute {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  if (path === '/watch' && params.get('v')) return { name: 'watch', videoId: params.get('v')! };
  if (path.startsWith('/shorts')) {
    const sid = path.split('/shorts/')[1]?.split('/')[0];
    return { name: 'shorts', shortId: sid || undefined };
  }
  if (path === '/search' && params.get('q')) return { name: 'search', query: params.get('q')! };
  if (path.startsWith('/channel/')) {
    return { name: 'channel', ref: decodeURIComponent(path.slice('/channel/'.length)) };
  }
  if (path === '/subscriptions') return { name: 'subscriptions' };
  if (path === '/history') return { name: 'history' };
  if (path.startsWith('/playlists')) {
    const pid = path.split('/playlists/')[1] || 'watch-later';
    return { name: 'playlists', playlistId: decodeURIComponent(pid) };
  }
  if (path === '/liked') return { name: 'liked' };
  if (path === '/downloads') return { name: 'downloads' };
  const cat = params.get('cat');
  return { name: 'home', cat: cat || undefined };
}

function routeToUrl(r: PageRoute): string {
  switch (r.name) {
    case 'home':
      return r.cat && r.cat !== 'all' ? `/?cat=${encodeURIComponent(r.cat)}` : '/';
    case 'watch':
      return `/watch?v=${encodeURIComponent(r.videoId)}`;
    case 'shorts':
      return r.shortId ? `/shorts/${encodeURIComponent(r.shortId)}` : '/shorts';
    case 'search':
      return `/search?q=${encodeURIComponent(r.query)}`;
    case 'channel':
      return `/channel/${encodeURIComponent(r.ref)}`;
    case 'subscriptions':
      return '/subscriptions';
    case 'history':
      return '/history';
    case 'playlists':
      return `/playlists/${encodeURIComponent(r.playlistId)}`;
    case 'liked':
      return '/liked';
    case 'downloads':
      return '/downloads';
  }
}

export function App() {
  const [route, setRoute] = useState<PageRoute>(() => parseLocationToRoute());
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const [settings, setSettings] = useState<AppSettings>({
    theme: 'dark',
    accentColor: 'violet',
    sponsorBlock: true,
    ambientMode: true,
    autoplay: true,
    backgroundPlay: true,
    defaultQuality: 'auto',
    pauseHistory: false,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'account' | 'playback' | 'youtube' | 'appearance'>('account');
  const [colorMenuOpen, setColorMenuOpen] = useState(false);
  const colorMenuRef = useRef<HTMLDivElement>(null);

  const [account, setAccount] = useState<AccountSession>({
    mode: 'guest',
    name: 'Guest',
    handle: '@guest',
    email: '',
    avatar: '',
    googleClientId: '',
    oauthToken: '',
    hasCookies: false,
    syncedAt: '',
  });
  const [affinities, setAffinities] = useState<{ key: string; kind: string; label: string; score: number }[]>([]);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);

  const [category, setCategory] = useState(() => {
    const r = parseLocationToRoute();
    return r.name === 'home' ? r.cat || 'all' : 'all';
  });
  const [feedVideos, setFeedVideos] = useState<VideoItem[]>([]);
  const [musicShelves, setMusicShelves] = useState<MusicShelf[]>([]);
  const [feedPage, setFeedPage] = useState(0);
  const [feedLoading, setFeedLoading] = useState(true);
  const [loadingMoreFeed, setLoadingMoreFeed] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [feedMoreError, setFeedMoreError] = useState('');
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());

  const [shortsList, setShortsList] = useState<VideoItem[]>([]);
  const [shortsLoading, setShortsLoading] = useState(false);

  const [searchInput, setSearchInput] = useState(() => {
    const init = parseLocationToRoute();
    return init.name === 'search' ? init.query : '';
  });
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [searchResults, setSearchResults] = useState<VideoItem[]>([]);
  const [searchContinuation, setSearchContinuation] = useState<string | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);
  const [searchMoreError, setSearchMoreError] = useState('');
  const [searchFilter, setSearchFilter] = useState<'all' | 'shorts' | 'medium' | 'long'>('all');
  const [searchSort, setSearchSort] = useState<'relevance' | 'views' | 'duration'>('relevance');
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const feedSentinelRef = useRef<HTMLDivElement>(null);
  const searchSentinelRef = useRef<HTMLDivElement>(null);

  const [activeVideo, setActiveVideo] = useState<VideoDetails | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [videoError, setVideoError] = useState('');
  const [theaterMode, setTheaterMode] = useState(false);
  const [queue, setQueue] = useState<VideoItem[]>([]);

  const [subscriptions, setSubscriptions] = useState<SubscriptionItem[]>([]);
  const [subsFeed, setSubsFeed] = useState<VideoItem[]>([]);
  const [subsLoading, setSubsLoading] = useState(false);
  const [historyItems, setHistoryItems] = useState<VideoItem[]>([]);
  const [likedItems, setLikedItems] = useState<VideoItem[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [playlistModalVideo, setPlaylistModalVideo] = useState<VideoItem | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2400);
  }, []);

  const pushRoute = useCallback((next: PageRoute, replace = false) => {
    const url = routeToUrl(next);
    if (replace) window.history.replaceState(next, '', url);
    else if (window.location.pathname + window.location.search !== url) {
      window.history.pushState(next, '', url);
    }
    setRoute(next);
  }, []);

  // Apply theme & accent color live
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'light') {
      root.classList.add('light');
      root.classList.remove('dark');
    } else {
      root.classList.add('dark');
      root.classList.remove('light');
    }
    root.setAttribute('data-accent', settings.accentColor || 'crimson');
  }, [settings.theme, settings.accentColor]);

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    try {
      const res = await api.updateSettings(patch);
      setSettings(res.settings);
    } catch {
      // ignore
    }
  }, []);

  const refreshCollections = useCallback(async () => {
    const [subsRes, histRes, likesRes, plRes, dlRes, affRes] = await Promise.allSettled([
      api.getSubscriptions(),
      api.getHistory(),
      api.getLikes(),
      api.getPlaylists(),
      api.getDownloads(),
      api.getAffinities(),
    ]);
    if (subsRes.status === 'fulfilled') setSubscriptions(subsRes.value.subscriptions);
    if (histRes.status === 'fulfilled') setHistoryItems(histRes.value.items);
    if (likesRes.status === 'fulfilled') setLikedItems(likesRes.value.items);
    if (plRes.status === 'fulfilled') setPlaylists(plRes.value.playlists);
    if (dlRes.status === 'fulfilled') setDownloads(dlRes.value.downloads);
    if (affRes.status === 'fulfilled') setAffinities(affRes.value.affinities);
  }, []);

  const loadFeed = useCallback(async (cat: string, refresh = false, page = 0, append = false) => {
    if (append) setLoadingMoreFeed(true);
    else setFeedLoading(true);
    setFeedError('');
    setFeedMoreError('');
    try {
      const res = await api.getFeed(cat, refresh, page);
      if (append) {
        setFeedVideos((prev) => {
          const seen = new Set(prev.map((v) => v.id));
          return [...prev, ...res.items.filter((v) => !seen.has(v.id))];
        });
      } else {
        setFeedVideos(res.items);
        setMusicShelves(res.shelves || []);
      }
      setFeedPage(page);
    } catch (err) {
      if (append) setFeedMoreError((err as Error).message || 'Failed to load more videos');
      else setFeedError((err as Error).message || 'Failed to load feed');
    } finally {
      setFeedLoading(false);
      setLoadingMoreFeed(false);
    }
  }, []);

  const openVideo = useCallback(
    async (videoOrId: VideoItem | string, skipPush = false) => {
      const id = typeof videoOrId === 'string' ? videoOrId : videoOrId.id;
      setMobileDrawerOpen(false);
      if (!skipPush) pushRoute({ name: 'watch', videoId: id });
      else setRoute({ name: 'watch', videoId: id });

      if (activeVideo?.id === id) return;

      setVideoLoading(true);
      setVideoError('');
      try {
        const details = await api.getVideo(id);
        setActiveVideo(details);
        api
          .recordHistory({
            id: details.id,
            title: details.title,
            channelId: details.channelId,
            channelName: details.channelName,
            thumbnail: details.thumbnail,
            duration: details.duration,
            progressSeconds: details.userState.resumeAt || 0,
            isShort: details.isShort,
          })
          .then(() => refreshCollections())
          .catch(() => {});
      } catch (err) {
        setVideoError((err as Error).message || 'Could not extract video stream');
      } finally {
        setVideoLoading(false);
      }
    },
    [activeVideo?.id, pushRoute, refreshCollections]
  );

  const openShorts = useCallback(
    async (shortId?: string, skipPush = false) => {
      setMobileDrawerOpen(false);
      if (!skipPush) pushRoute({ name: 'shorts', shortId });
      else setRoute({ name: 'shorts', shortId });
      if (shortsList.length === 0) {
        setShortsLoading(true);
        try {
          const res = await api.getShorts(false);
          setShortsList(res.items);
        } catch {
          // ignore
        } finally {
          setShortsLoading(false);
        }
      }
    },
    [pushRoute, shortsList.length]
  );

  const runSearch = useCallback(
    async (query: string, filter = searchFilter, sort = searchSort, continuation?: string, skipPush = false) => {
      const parsed = parseYouTubeInput(query);
      setSuggestOpen(false);
      setMobileDrawerOpen(false);

      if (!continuation) {
        if (parsed.type === 'video') {
          openVideo(parsed.value);
          return;
        }
        if (parsed.type === 'short') {
          openShorts(parsed.value);
          return;
        }
        if (parsed.type === 'channel') {
          pushRoute({ name: 'channel', ref: parsed.value });
          return;
        }
      }

      if (!parsed.value && !continuation) return;
      if (!continuation) {
        if (!skipPush) pushRoute({ name: 'search', query: parsed.value });
        else setRoute({ name: 'search', query: parsed.value });
        setSearchLoading(true);
        setSearchMoreError('');
      } else {
        setLoadingMoreSearch(true);
        setSearchMoreError('');
      }

      try {
        const res = await api.search(parsed.value, filter, sort, continuation);
        if (continuation) {
          setSearchResults((prev) => {
            const seen = new Set(prev.map((v) => v.id));
            return [...prev, ...res.items.filter((v) => !seen.has(v.id))];
          });
        } else {
          setSearchResults(res.items);
        }
        setSearchContinuation(res.continuation);
      } catch {
        if (continuation) setSearchMoreError('Could not load more results. Check your connection and retry.');
        else setSearchResults([]);
      } finally {
        setSearchLoading(false);
        setLoadingMoreSearch(false);
      }
    },
    [searchFilter, searchSort, openVideo, openShorts, pushRoute]
  );

  useEffect(() => {
    api.getSettings().then((r) => setSettings(r.settings)).catch(() => {});
    api.getAccount().then((r) => setAccount(r.account)).catch(() => {});
    refreshCollections();

    const initRoute = parseLocationToRoute();
    if (initRoute.name === 'watch') openVideo(initRoute.videoId, true);
    else if (initRoute.name === 'search') runSearch(initRoute.query, 'all', 'relevance', undefined, true);
    else if (initRoute.name === 'shorts') openShorts(initRoute.shortId, true);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authResult = params.get('auth_ok');
    const authError = params.get('auth_error');
    if (!authResult && !authError) return;

    params.delete('auth_ok');
    params.delete('auth_error');
    const query = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
    );

    if (authResult === 'google') {
      api.getAccount().then((r) => setAccount(r.account)).catch(() => {});
      refreshCollections();
      loadFeed(category, true, 0, false);
      showToast('Signed in with Google & synced');
      return;
    }

    const messages: Record<string, string> = {
      missing_env_google: 'Google sign-in is not configured. Check the server .env settings.',
      invalid_oauth_state: 'Google sign-in expired or could not be verified. Please try again.',
      oauth_cancelled: 'Google sign-in was cancelled.',
      token_exchange_failed: 'Google could not complete sign-in. Please try again.',
      profile_fetch_failed: 'Google profile could not be loaded.',
      unverified_google_email: 'Use a Google account with a verified email address.',
    };
    showToast(messages[authError || ''] || 'Google sign-in failed. Please try again.');
  }, [refreshCollections, showToast]);

  useEffect(() => {
    const onPop = () => {
      const next = parseLocationToRoute();
      setRoute(next);
      if (next.name === 'watch') openVideo(next.videoId, true);
      else if (next.name === 'search') runSearch(next.query, searchFilter, searchSort, undefined, true);
      else if (next.name === 'home' && next.cat) setCategory(next.cat);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [openVideo, runSearch, searchFilter, searchSort]);

  useEffect(() => {
    loadFeed(category, false, 0, false);
  }, [category, loadFeed]);

  useEffect(() => {
    const hasActive = downloads.some((d) => d.status === 'downloading' || d.status === 'processing');
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      api.getDownloads().then((r) => setDownloads(r.downloads)).catch(() => {});
    }, 1200);
    return () => clearInterval(timer);
  }, [downloads]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) setSuggestOpen(false);
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) setAccountMenuOpen(false);
      if (colorMenuRef.current && !colorMenuRef.current.contains(e.target as Node)) setColorMenuOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  useEffect(() => {
    const el = feedSentinelRef.current;
    if (!el || route.name !== 'home' || feedLoading || loadingMoreFeed || feedMoreError) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) loadFeed(category, false, feedPage + 1, true);
      },
      { rootMargin: '400px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [route.name, category, feedPage, feedLoading, loadingMoreFeed, feedMoreError, loadFeed]);

  useEffect(() => {
    const el = searchSentinelRef.current;
    if (!el || route.name !== 'search' || !searchContinuation || loadingMoreSearch || searchMoreError) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) runSearch(route.query, searchFilter, searchSort, searchContinuation);
      },
      { rootMargin: '400px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [route, searchContinuation, loadingMoreSearch, searchMoreError, searchFilter, searchSort, runSearch]);

  useEffect(() => {
    if (!suggestOpen) return;
    const timer = window.setTimeout(() => {
      api.suggest(searchInput).then((r) => setSuggestions(r.suggestions)).catch(() => {});
    }, 160);
    return () => clearTimeout(timer);
  }, [searchInput, suggestOpen]);

  const loadSubscriptionsFeed = useCallback(async (refresh = false) => {
    setSubsLoading(true);
    try {
      const res = await api.getSubscriptionsFeed(refresh);
      setSubsFeed(res.items);
    } catch {
      setSubsFeed([]);
    } finally {
      setSubsLoading(false);
    }
  }, []);

  const navigateTo = (next: PageRoute) => {
    setMobileDrawerOpen(false);
    pushRoute(next);
    if (next.name === 'subscriptions' && subsFeed.length === 0) loadSubscriptionsFeed(false);
    if (next.name === 'shorts' && shortsList.length === 0) {
      setShortsLoading(true);
      api
        .getShorts(false)
        .then((r) => setShortsList(r.items))
        .catch(() => {})
        .finally(() => setShortsLoading(false));
    }
    if (['history', 'playlists', 'liked', 'downloads'].includes(next.name)) {
      refreshCollections();
    }
  };

  const watchLaterPlaylist = playlists.find((p) => p.isSystem || p.id.startsWith('watch-later'));
  const watchLaterIds = new Set(watchLaterPlaylist?.items?.map((i) => i.id) || []);

  const handleWatchLater = async (video: VideoItem) => {
    if (watchLaterIds.has(video.id)) {
      await api.removeFromPlaylist('watch-later', video.id);
      showToast('Removed from Watch later');
    } else {
      await api.addToPlaylist('watch-later', video);
      showToast('Saved to Watch later');
    }
    refreshCollections();
  };

  const handleAddToQueue = (video: VideoItem) => {
    setQueue((prev) => (prev.some((q) => q.id === video.id) ? prev : [...prev, video]));
    showToast('Added to queue');
  };

  const handleStartMusicMix = async (seedVideo: VideoItem) => {
    showToast('Building Radio Mix...');
    try {
      const mix = await api.getVideoMix(seedVideo.id);
      setQueue(mix.items);
      openVideo(seedVideo);
    } catch {
      openVideo(seedVideo);
    }
  };

  const handleDownload = async (video: VideoItem, mode: 'video' | 'audio' = 'video', quality = '1080') => {
    await api.startDownload({
      videoId: video.id,
      title: video.title,
      channelName: video.channelName,
      thumbnail: video.thumbnail,
      mode,
      quality,
    });
    showToast('Download started');
    refreshCollections();
  };

  const activeDownloadCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'processing'
  ).length;

  const isMinimized = Boolean(activeVideo && route.name !== 'watch');
  const visibleFeedVideos = feedVideos.filter((v) => !hiddenIds.has(v.id));

  const openSettingsTab = (tab: 'account' | 'playback' | 'youtube' | 'appearance') => {
    setSettingsInitialTab(tab);
    setSettingsOpen(true);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
        {/* Official Material Design 3 Top App Bar + Full-Pill M3 Search Bar */}
        <header className="sticky top-0 z-40 flex h-16 items-center justify-between gap-2 bg-[var(--md-sys-color-surface)] px-3 sm:gap-4 sm:px-6">
          {mobileSearchOpen ? (
            <div ref={searchBoxRef} className="relative flex w-full items-center gap-2 sm:hidden">
              <button
                type="button"
                onClick={() => {
                  setMobileSearchOpen(false);
                  setSuggestOpen(false);
                }}
                aria-label="Close search"
                className="rounded-full p-2 text-[var(--ink-primary)] hover:bg-white/10"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setMobileSearchOpen(false);
                  runSearch(searchInput);
                }}
                className="m3-tonal-pill flex h-11 flex-1 items-center overflow-hidden rounded-full px-1 focus-within:border-[var(--accent-lilac)]"
              >
                <input
                  type="text"
                  autoFocus
                  value={searchInput}
                  onFocus={() => setSuggestOpen(true)}
                  onChange={(e) => {
                    setSearchInput(e.target.value);
                    setSuggestOpen(true);
                  }}
                  placeholder="Search YouTube or paste URL..."
                  className="w-full bg-transparent px-3 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] focus:outline-none"
                />
                {searchInput && (
                  <button type="button" onClick={() => setSearchInput('')} className="p-2 text-[var(--ink-secondary)]">
                    <X className="h-4 w-4" />
                  </button>
                )}
                <button type="submit" aria-label="Submit search" className="rounded-full bg-[var(--accent-lilac)] p-2 text-[var(--accent-lilac-ink)]">
                  <Search className="h-4 w-4" />
                </button>
              </form>
              <AnimatePresence>
                {suggestOpen && suggestions.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="m3-dialog absolute inset-x-0 top-14 z-50 overflow-hidden rounded-[24px] py-2"
                  >
                    {suggestions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setSearchInput(s);
                          setMobileSearchOpen(false);
                          runSearch(s);
                        }}
                        className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-white/10"
                      >
                        <Search className="h-4 w-4 text-[var(--ink-secondary)]" />
                        <span className="truncate">{s}</span>
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5 sm:gap-3">
                <button
                  type="button"
                  onClick={() => {
                    if (window.innerWidth < 768) setMobileDrawerOpen((o) => !o);
                    else setSidebarExpanded((e) => !e);
                  }}
                  aria-label="Toggle navigation"
                  className="rounded-full p-2.5 text-[var(--ink-primary)] transition-colors hover:bg-white/10"
                >
                  <Menu className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setCategory('all');
                    navigateTo({ name: 'home', cat: 'all' });
                  }}
                  className="flex items-center gap-2 text-left"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[var(--accent-lilac)] text-[var(--accent-lilac-ink)] shadow-sm">
                    <Play className="h-4 w-4 fill-current" />
                  </span>
                  <span className="text-base font-bold tracking-[-0.02em] sm:text-lg">VeloTube</span>
                </button>

                <div className="ml-1 hidden items-center gap-0.5 lg:flex">
                  <button
                    type="button"
                    onClick={() => window.history.back()}
                    title="Back"
                    className="rounded-full p-2 text-[var(--ink-secondary)] hover:bg-white/10 hover:text-[var(--ink-primary)]"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => window.history.forward()}
                    title="Forward"
                    className="rounded-full p-2 text-[var(--ink-secondary)] hover:bg-white/10 hover:text-[var(--ink-primary)]"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Desktop M3 Search Pill Bar */}
              <div ref={searchBoxRef} className="relative hidden flex-1 max-w-2xl sm:block">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runSearch(searchInput);
                  }}
                  className="flex h-12 items-center overflow-hidden rounded-full bg-[var(--md-sys-color-surface-container-high)] px-1 transition-shadow focus-within:ring-2 focus-within:ring-[var(--md-sys-color-primary)]"
                >
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchInput}
                    onFocus={() => setSuggestOpen(true)}
                    onChange={(e) => {
                      setSearchInput(e.target.value);
                      setSuggestOpen(true);
                    }}
                    placeholder="Search videos, music, live streams, or paste YouTube URL..."
                    className="w-full bg-transparent px-4 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] focus:outline-none"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      onClick={() => setSearchInput('')}
                      aria-label="Clear search"
                      className="p-2 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="submit"
                    aria-label="Search"
                    className="flex h-full items-center border-l border-[var(--border-hairline)] bg-white/5 px-5 text-[var(--ink-primary)] hover:bg-white/10"
                  >
                    <Search className="h-4 w-4" />
                  </button>
                </form>

                <AnimatePresence>
                  {suggestOpen && suggestions.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.14 }}
                      className="m3-dialog absolute inset-x-0 top-13 z-50 overflow-hidden rounded-[24px] py-2"
                    >
                      {suggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => {
                            setSearchInput(s);
                            runSearch(s);
                          }}
                          className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-white/10"
                        >
                          <Search className="h-4 w-4 text-[var(--ink-secondary)]" />
                          <span className="truncate">{s}</span>
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Right Controls: Mobile Search Button, Queue, Color Seed, Theme, Account */}
              <div className="flex items-center gap-1 sm:gap-1.5">
                <button
                  type="button"
                  onClick={() => setMobileSearchOpen(true)}
                  aria-label="Open search"
                  className="rounded-full p-2.5 text-[var(--ink-primary)] hover:bg-white/10 sm:hidden"
                >
                  <Search className="h-5 w-5" />
                </button>
                {queue.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (activeVideo) pushRoute({ name: 'watch', videoId: activeVideo.id });
                      else openVideo(queue[0]);
                    }}
                    className="m3-tonal-pill hidden items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold sm:inline-flex"
                  >
                    <ListMusic className="h-4 w-4 text-[var(--accent-lilac)]" />
                    <span className="font-mono-num">{queue.length}</span>
                  </button>
                )}

                {/* Quick Material You Color Picker */}
                <div ref={colorMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setColorMenuOpen((o) => !o)}
                    title="Change theme color"
                    aria-label="Change theme color"
                    className="rounded-full p-2 text-[var(--ink-secondary)] hover:bg-white/10 hover:text-[var(--ink-primary)]"
                  >
                    <Palette className="h-5 w-5" />
                  </button>
                  {colorMenuOpen && (
                    <div className="m3-dialog absolute right-0 top-12 z-50 w-56 rounded-[24px] p-3.5">
                      <p className="mb-2.5 text-xs font-semibold text-[var(--ink-secondary)]">Material You seed</p>
                      <div className="grid grid-cols-3 gap-2">
                        {ACCENT_SWATCHES.map((sw) => (
                          <button
                            key={sw.id}
                            type="button"
                            onClick={() => {
                              updateSettings({ accentColor: sw.id });
                              setColorMenuOpen(false);
                            }}
                            className={`flex flex-col items-center gap-1.5 rounded-2xl p-2 text-[11px] hover:bg-white/10 ${
                              settings.accentColor === sw.id ? 'm3-active-pill font-semibold' : ''
                            }`}
                          >
                            <span className="h-5 w-5 rounded-full shadow-sm" style={{ backgroundColor: sw.hex }} />
                            <span>{sw.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
                  aria-label="Toggle dark/light mode"
                  className="rounded-full p-2 text-[var(--ink-secondary)] hover:bg-white/10 hover:text-[var(--ink-primary)]"
                >
                  {settings.theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
                </button>

                <button
                  type="button"
                  onClick={() => openSettingsTab('playback')}
                  aria-label="Settings"
                  className="hidden rounded-full p-2 text-[var(--ink-secondary)] hover:bg-white/10 hover:text-[var(--ink-primary)] sm:inline-flex"
                >
                  <Settings className="h-5 w-5" />
                </button>

                {/* Account / Guest Switcher */}
                <div ref={accountMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setAccountMenuOpen((o) => !o)}
                    className="m3-tonal-pill inline-flex h-10 items-center gap-2 rounded-full px-2.5 sm:px-3.5 text-xs font-semibold hover:border-[var(--border-specular)]"
                  >
                    {account.avatar ? (
                      <img src={account.avatar} alt={account.name} className="h-6 w-6 rounded-full object-cover" />
                    ) : account.mode === 'guest' ? (
                      <LogIn className="h-4 w-4 text-[var(--accent-lilac)]" />
                    ) : (
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                    )}
                    <span className="hidden max-w-[100px] truncate sm:inline">{account.mode === 'guest' ? 'Guest' : account.name}</span>
                  </button>

                  {accountMenuOpen && (
                    <div className="m3-dialog absolute right-0 top-12 z-50 w-64 rounded-[24px] p-2.5 text-xs">
                      <div className="border-b border-[var(--border-hairline)] px-3 pb-2.5 pt-1">
                        <p className="text-sm font-bold text-[var(--ink-primary)]">{account.name}</p>
                        <p className="text-[11px] text-[var(--ink-secondary)]">
                          {account.mode === 'youtube_cookies'
                            ? 'YouTube session connected'
                            : account.mode === 'google_oauth'
                            ? account.email || 'Connected account'
                            : account.mode === 'local_account'
                            ? account.email
                            : 'Guest mode'}
                        </p>
                      </div>
                      <div className="mt-1.5 space-y-1">
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            openSettingsTab('account');
                          }}
                          className="flex w-full items-center justify-between rounded-full px-3.5 py-2.5 text-left font-medium hover:bg-white/10"
                        >
                          <span>{account.mode === 'guest' ? 'Sign in or create account' : 'Manage account & sync'}</span>
                        </button>
                        {account.mode !== 'guest' && (
                          <button
                            type="button"
                            onClick={async () => {
                              setAccountMenuOpen(false);
                              const res = await api.switchGuest();
                              setAccount(res.account);
                              refreshCollections();
                              loadFeed(category, true, 0, false);
                              showToast('Switched to Guest');
                            }}
                            className="flex w-full items-center justify-between rounded-full px-3.5 py-2.5 text-left font-medium text-[var(--ink-secondary)] hover:bg-white/10 hover:text-[var(--ink-primary)]"
                          >
                            <span>Switch to Guest</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </header>

        <div className="flex">
          {/* Official Material Design 3 Navigation Drawer (256px) / Navigation Rail (88px) */}
          {route.name !== 'watch' && (
            <aside
              className={`sticky top-16 hidden h-[calc(100vh-64px)] shrink-0 flex-col overflow-y-auto bg-[var(--md-sys-color-surface)] py-3 transition-[width] duration-200 md:flex ${
                sidebarExpanded ? 'w-[252px] px-3' : 'w-[88px] px-2'
              }`}
            >
              <nav className="space-y-1">
                <SidebarItem
                  expanded={sidebarExpanded}
                  active={route.name === 'home' && category === 'all'}
                  icon={<Home className="h-5 w-5" />}
                  label="Home"
                  onClick={() => {
                    setCategory('all');
                    navigateTo({ name: 'home', cat: 'all' });
                  }}
                />
                <SidebarItem
                  expanded={sidebarExpanded}
                  active={route.name === 'shorts'}
                  icon={<Flame className="h-5 w-5" />}
                  label="Shorts"
                  onClick={() => navigateTo({ name: 'shorts' })}
                />
                <SidebarItem
                  expanded={sidebarExpanded}
                  active={route.name === 'home' && category === 'live'}
                  icon={<Radio className="h-5 w-5" />}
                  label="Live"
                  onClick={() => {
                    setCategory('live');
                    navigateTo({ name: 'home', cat: 'live' });
                  }}
                />
                <SidebarItem
                  expanded={sidebarExpanded}
                  active={route.name === 'home' && category === 'music'}
                  icon={<Music2 className="h-5 w-5" />}
                  label="Music"
                  onClick={() => {
                    setCategory('music');
                    navigateTo({ name: 'home', cat: 'music' });
                  }}
                />
                <SidebarItem
                  expanded={sidebarExpanded}
                  active={route.name === 'subscriptions'}
                  icon={<Tv className="h-5 w-5" />}
                  label="Subscriptions"
                  onClick={() => navigateTo({ name: 'subscriptions' })}
                />
              </nav>

              <div className="my-3 border-t border-[var(--border-hairline)]" />

              {sidebarExpanded && (
                <p className="mb-1.5 px-3 text-xs font-semibold text-[var(--ink-secondary)]">You</p>
              )}
              <nav className="space-y-1">
                <SidebarItem
                  expanded={sidebarExpanded}
                  active={route.name === 'history'}
                  icon={<History className="h-5 w-5" />}
                  label="History"
                  onClick={() => navigateTo({ name: 'history' })}
                />
                <SidebarItem
                  expanded={sidebarExpanded}
                  active={route.name === 'playlists' && route.playlistId === 'watch-later'}
                  icon={<Clock className="h-5 w-5" />}
                  label="Watch later"
                  onClick={() => navigateTo({ name: 'playlists', playlistId: 'watch-later' })}
                />
                <SidebarItem
                  expanded={sidebarExpanded}
                  active={route.name === 'playlists' && route.playlistId !== 'watch-later'}
                  icon={<ListVideo className="h-5 w-5" />}
                  label="Playlists"
                  onClick={() => navigateTo({ name: 'playlists', playlistId: playlists[1]?.id || 'watch-later' })}
                />
                <SidebarItem
                  expanded={sidebarExpanded}
                  active={route.name === 'liked'}
                  icon={<ThumbsUp className="h-5 w-5" />}
                  label="Liked videos"
                  onClick={() => navigateTo({ name: 'liked' })}
                />
                <SidebarItem
                  expanded={sidebarExpanded}
                  active={route.name === 'downloads'}
                  icon={<Download className="h-5 w-5" />}
                  label="Downloads"
                  badge={activeDownloadCount > 0 ? activeDownloadCount : undefined}
                  onClick={() => navigateTo({ name: 'downloads' })}
                />
              </nav>

              {sidebarExpanded && subscriptions.length > 0 && (
                <>
                  <div className="my-3 border-t border-[var(--border-hairline)]" />
                  <p className="mb-1.5 px-3 text-xs font-semibold text-[var(--ink-secondary)]">Subscriptions</p>
                  <div className="space-y-0.5">
                    {subscriptions.map((sub) => (
                      <button
                        key={sub.channelId}
                        type="button"
                        onClick={() =>
                          navigateTo({
                            name: 'channel',
                            ref: sub.channelHandle || sub.channelId,
                            title: sub.channelName,
                          })
                        }
                        className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-[var(--ink-secondary)] transition-colors hover:bg-white/[0.06] hover:text-[var(--ink-primary)]"
                      >
                        <span
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                          style={{ backgroundColor: getInitialsColor(sub.channelName) }}
                        >
                          {sub.channelName.charAt(0).toUpperCase()}
                        </span>
                        <span className="truncate">{sub.channelName}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </aside>
          )}

          {/* Mobile Drawer */}
          <AnimatePresence>
            {mobileDrawerOpen && (
              <div className="fixed inset-0 z-50 flex md:hidden">
                <div className="fixed inset-0 bg-black/65 backdrop-blur-sm" onClick={() => setMobileDrawerOpen(false)} />
                <motion.aside
                  initial={{ x: -280 }}
                  animate={{ x: 0 }}
                  exit={{ x: -280 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 32 }}
                  className="m3-dialog relative z-10 flex h-full w-72 flex-col overflow-y-auto rounded-r-[28px] border-l-0 p-3.5"
                >
                  <div className="mb-3 flex items-center justify-between px-2">
                    <span className="text-base font-bold">VeloTube</span>
                    <button type="button" onClick={() => setMobileDrawerOpen(false)} className="rounded-lg p-1.5 hover:bg-white/10">
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                  <div className="space-y-1 text-sm">
                    <DrawerItem icon={<Home className="h-4 w-4" />} label="Home" onClick={() => { setCategory('all'); navigateTo({ name: 'home', cat: 'all' }); }} />
                    <DrawerItem icon={<Flame className="h-4 w-4" />} label="Shorts" onClick={() => navigateTo({ name: 'shorts' })} />
                    <DrawerItem icon={<Radio className="h-4 w-4" />} label="Live" onClick={() => { setCategory('live'); navigateTo({ name: 'home', cat: 'live' }); }} />
                    <DrawerItem icon={<Music2 className="h-4 w-4" />} label="Music" onClick={() => { setCategory('music'); navigateTo({ name: 'home', cat: 'music' }); }} />
                    <DrawerItem icon={<Tv className="h-4 w-4" />} label="Subscriptions" onClick={() => navigateTo({ name: 'subscriptions' })} />
                    <div className="my-2 border-t border-[var(--border-hairline)]" />
                    <DrawerItem icon={<History className="h-4 w-4" />} label="History" onClick={() => navigateTo({ name: 'history' })} />
                    <DrawerItem icon={<Clock className="h-4 w-4" />} label="Watch later" onClick={() => navigateTo({ name: 'playlists', playlistId: 'watch-later' })} />
                    <DrawerItem icon={<ListVideo className="h-4 w-4" />} label="Playlists" onClick={() => navigateTo({ name: 'playlists', playlistId: playlists[1]?.id || 'watch-later' })} />
                    <DrawerItem icon={<ThumbsUp className="h-4 w-4" />} label="Liked videos" onClick={() => navigateTo({ name: 'liked' })} />
                    <DrawerItem icon={<Download className="h-4 w-4" />} label="Downloads" onClick={() => navigateTo({ name: 'downloads' })} />
                    <DrawerItem icon={<Settings className="h-4 w-4" />} label="Settings & Account" onClick={() => { setMobileDrawerOpen(false); openSettingsTab('account'); }} />
                  </div>
                </motion.aside>
              </div>
            )}
          </AnimatePresence>

          {/* Main Content Area (Mobile Bottom Nav clearance) */}
          <main className="min-w-0 flex-1 pb-24 md:pb-12">
            {route.name === 'home' && (
              <div>
                {/* Official Material Design 3 Filter Chip Rail */}
                <div className="sticky top-16 z-30 flex items-center justify-between gap-2 border-b border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface)] px-3 py-2.5 sm:gap-3 sm:px-6">
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                    {CATEGORIES.map((c) => {
                      const active = category === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setCategory(c.id);
                            pushRoute({ name: 'home', cat: c.id }, true);
                          }}
                          className={`relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-3.5 text-xs font-medium sm:text-sm transition-colors ${
                            active
                              ? 'm3-active-pill border border-transparent'
                              : 'border border-[var(--md-sys-color-outline)] bg-transparent text-[var(--ink-primary)] hover:bg-white/8'
                          }`}
                        >
                          {active && <Check className="relative z-10 h-4 w-4" />}
                          <span className="relative z-10">{c.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => loadFeed(category, true, 0, false)}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--md-sys-color-outline)] px-3 text-xs font-medium text-[var(--ink-secondary)] hover:bg-white/8 hover:text-[var(--ink-primary)]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${feedLoading ? 'animate-spin' : ''}`} />
                    <span className="hidden sm:inline">Refresh</span>
                  </button>
                </div>

                <div className="mx-auto max-w-[1680px] px-3 py-4 sm:px-6 sm:py-6">
                  {/* Material Design 3 Featured Showcase Card (Filled Container + 28dp corners) */}
                  {category === 'all' && visibleFeedVideos[0] && (
                    <section className="relative mb-6 flex flex-col justify-between gap-5 overflow-hidden rounded-[28px] bg-[var(--md-sys-color-surface-container-high)] p-4 sm:mb-7 sm:flex-row sm:items-center sm:p-6">
                      <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-4 sm:flex-row sm:items-center sm:gap-6">
                        <button
                          type="button"
                          onClick={() => openVideo(visibleFeedVideos[0])}
                          className="group relative aspect-video w-full shrink-0 overflow-hidden rounded-[20px] bg-black/50 sm:w-72"
                        >
                          <img
                            src={visibleFeedVideos[0].thumbnail}
                            alt={visibleFeedVideos[0].title}
                            onError={(e) => {
                              e.currentTarget.src = `https://i.ytimg.com/vi/${visibleFeedVideos[0].id}/hqdefault.jpg`;
                            }}
                            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                          />
                          <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100">
                            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-md">
                              <Play className="h-5 w-5 fill-current ml-0.5" />
                            </span>
                          </span>
                        </button>

                        <div className="min-w-0 flex-1">
                          <span className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-[var(--md-sys-color-primary-container)] px-3 py-1 text-[11px] font-medium text-[var(--md-sys-color-on-primary-container)]">
                            Featured for you
                          </span>
                          <h1 className="line-clamp-2 text-xl font-medium leading-snug tracking-normal sm:text-2xl">
                            {visibleFeedVideos[0].title}
                          </h1>
                          <p className="mt-1 text-sm text-[var(--ink-secondary)]">
                            {visibleFeedVideos[0].channelName}
                          </p>
                          <div className="mt-4 flex flex-wrap items-center gap-3">
                            <button
                              type="button"
                              onClick={() => openVideo(visibleFeedVideos[0])}
                              className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--md-sys-color-primary)] px-6 text-sm font-medium text-[var(--md-sys-color-on-primary)] transition-opacity hover:opacity-90"
                            >
                              <Play className="h-4 w-4 fill-current" />
                              <span>Watch now</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStartMusicMix(visibleFeedVideos[0])}
                              className="inline-flex h-10 items-center gap-2 rounded-full border border-[var(--md-sys-color-outline)] px-5 text-sm font-medium text-[var(--md-sys-color-primary)] hover:bg-white/8"
                            >
                              <Radio className="h-4 w-4" />
                              <span>Start Mix</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </section>
                  )}

                  {/* Real YouTube Music Shelves on Music Tab */}
                  {category === 'music' && musicShelves.length > 0 && (
                    <div className="mb-8 space-y-8">
                      {musicShelves.map((shelf) => (
                        <section key={shelf.title}>
                          <div className="mb-3.5 flex items-center justify-between">
                            <h2 className="text-lg font-bold tracking-[-0.02em]">{shelf.title}</h2>
                            <button
                              type="button"
                              onClick={() => {
                                if (shelf.items.length > 0) {
                                  setQueue(shelf.items.slice(1));
                                  openVideo(shelf.items[0]);
                                  showToast(`Playing "${shelf.title}"`);
                                }
                              }}
                              className="glass-pill inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold hover:border-[var(--accent-lilac)]"
                            >
                              <Play className="h-3.5 w-3.5 fill-current text-[var(--accent-lilac)]" />
                              <span>Play all</span>
                            </button>
                          </div>
                          <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
                            {shelf.items.map((track) => (
                              <div key={track.id} className="w-64 shrink-0 sm:w-72">
                                <VideoCard
                                  video={track}
                                  inWatchLater={watchLaterIds.has(track.id)}
                                  onWatch={() => handleStartMusicMix(track)}
                                  onChannel={(ref, name) => navigateTo({ name: 'channel', ref, title: name })}
                                  onWatchLater={handleWatchLater}
                                  onAddToQueue={handleAddToQueue}
                                  onSaveToPlaylist={setPlaylistModalVideo}
                                  onDownload={(vid) => handleDownload(vid, 'audio', '320')}
                                />
                              </div>
                            ))}
                          </div>
                        </section>
                      ))}
                    </div>
                  )}

                  {feedError ? (
                    <div className="glass-panel rounded-2xl p-8 text-center">
                      <p className="text-base font-semibold">Unable to fetch feed</p>
                      <p className="mt-1 text-sm text-[var(--ink-secondary)]">{feedError}</p>
                      <button
                        type="button"
                        onClick={() => loadFeed(category, true, 0, false)}
                        className="mt-4 rounded-full bg-[var(--accent-lilac)] px-5 py-2 text-sm font-bold text-[var(--accent-lilac-ink)]"
                      >
                        Retry
                      </button>
                    </div>
                  ) : feedLoading && visibleFeedVideos.length === 0 ? (
                    <div className="grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {Array.from({ length: 16 }).map((_, i) => (
                        <div key={i} className="space-y-3 animate-pulse">
                          <div className="aspect-video rounded-xl bg-white/10" />
                          <div className="flex gap-3">
                            <div className="h-9 w-9 shrink-0 rounded-full bg-white/10" />
                            <div className="flex-1 space-y-2">
                              <div className="h-4 w-11/12 rounded bg-white/10" />
                              <div className="h-3 w-3/5 rounded bg-white/10" />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {visibleFeedVideos.map((v) => (
                          <VideoCard
                            key={v.id}
                            video={v}
                            inWatchLater={watchLaterIds.has(v.id)}
                            onWatch={(vid) =>
                              vid.isShort
                                ? openShorts(vid.id)
                                : category === 'music'
                                ? handleStartMusicMix(vid)
                                : openVideo(vid)
                            }
                            onChannel={(ref, name) => navigateTo({ name: 'channel', ref, title: name })}
                            onWatchLater={handleWatchLater}
                            onAddToQueue={handleAddToQueue}
                            onSaveToPlaylist={setPlaylistModalVideo}
                            onDownload={(vid) => handleDownload(vid, 'video', '1080')}
                            onHide={(id) => {
                              setHiddenIds((prev) => new Set(prev).add(id));
                              api.recordAffinity({ action: 'hide', videoId: id, channelName: v.channelName }).catch(() => {});
                              showToast('Hidden from feed');
                            }}
                          />
                        ))}
                      </div>

                      <div ref={feedSentinelRef} className="mt-8 flex flex-col items-center justify-center gap-4 py-4">
                        {feedMoreError && (
                          <div role="alert" className="flex flex-wrap items-center justify-center gap-3 text-sm text-[var(--ink-secondary)]">
                            <span>{feedMoreError}</span>
                            <button
                              type="button"
                              onClick={() => loadFeed(category, false, feedPage + 1, true)}
                              className="glass-pill inline-flex items-center gap-2 rounded-xl px-3 py-2 font-semibold text-[var(--ink-primary)] hover:border-[var(--accent-lilac)]"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              Retry
                            </button>
                          </div>
                        )}
                        {loadingMoreFeed && (
                          <>
                            <div className="grid w-full grid-cols-1 gap-x-5 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                              {[1, 2, 3, 4].map((i) => (
                                <div key={i} className="space-y-3 animate-pulse">
                                  <div className="aspect-video rounded-xl bg-white/10" />
                                  <div className="h-3.5 w-4/5 rounded bg-white/10" />
                                </div>
                              ))}
                            </div>
                            <div className="glass-pill inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-xs font-semibold text-[var(--ink-primary)]">
                              <span className="flex items-end gap-0.5 h-3">
                                <span className="w-1 h-2 rounded-full bg-[var(--accent-lilac)] animate-bounce" />
                                <span className="w-1 h-3 rounded-full bg-[var(--accent-lilac)] animate-bounce [animation-delay:120ms]" />
                                <span className="w-1 h-2 rounded-full bg-[var(--accent-lilac)] animate-bounce [animation-delay:240ms]" />
                              </span>
                              <span>Fetching next batch</span>
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* SEARCH RESULTS */}
            {route.name === 'search' && (
              <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
                  <div>
                    <h1 className="text-lg font-bold">Results for "{route.query}"</h1>
                    <p className="text-xs text-[var(--ink-secondary)]">{searchResults.length} videos</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <SlidersHorizontal className="h-4 w-4 text-[var(--ink-secondary)]" />
                    {(['all', 'shorts', 'medium', 'long'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => {
                          setSearchFilter(f);
                          runSearch(route.query, f, searchSort);
                        }}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-semibold capitalize ${
                          searchFilter === f
                            ? 'bg-[var(--accent-lilac)] text-[var(--accent-lilac-ink)]'
                            : 'glass-pill text-[var(--ink-secondary)]'
                        }`}
                      >
                        {f === 'medium' ? '4–20 min' : f === 'long' ? '20+ min' : f}
                      </button>
                    ))}
                    <select
                      value={searchSort}
                      onChange={(e) => {
                        const s = e.target.value as 'relevance' | 'views' | 'duration';
                        setSearchSort(s);
                        runSearch(route.query, searchFilter, s);
                      }}
                      className="glass-pill rounded-xl px-3 py-1.5 text-xs font-medium outline-none"
                    >
                      <option value="relevance">Relevance</option>
                      <option value="views">Most viewed</option>
                      <option value="duration">Longest first</option>
                    </select>
                  </div>
                </div>

                {searchLoading ? (
                  <div className="space-y-4">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} className="glass-surface flex gap-4 rounded-2xl p-3 animate-pulse">
                        <div className="aspect-video w-64 rounded-xl bg-white/10" />
                        <div className="flex-1 space-y-2 py-2">
                          <div className="h-4 w-2/3 rounded bg-white/10" />
                          <div className="h-3 w-1/3 rounded bg-white/10" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : searchResults.length === 0 ? (
                  <p className="py-12 text-center text-sm text-[var(--ink-secondary)]">
                    No matching videos found. Try another query or paste a direct YouTube URL.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {searchResults.map((v) => (
                      <VideoCard
                        key={v.id}
                        video={v}
                        layout="row"
                        inWatchLater={watchLaterIds.has(v.id)}
                        onWatch={(vid) => (vid.isShort ? openShorts(vid.id) : openVideo(vid))}
                        onChannel={(ref, name) => navigateTo({ name: 'channel', ref, title: name })}
                        onWatchLater={handleWatchLater}
                        onAddToQueue={handleAddToQueue}
                        onSaveToPlaylist={setPlaylistModalVideo}
                        onDownload={(vid) => handleDownload(vid, 'video', '1080')}
                      />
                    ))}

                    {searchContinuation && (
                      <div ref={searchSentinelRef} className="py-4 text-center text-xs text-[var(--ink-secondary)]">
                        {searchMoreError ? (
                          <div role="alert" className="flex flex-wrap items-center justify-center gap-3">
                            <span>{searchMoreError}</span>
                            <button
                              type="button"
                              onClick={() => runSearch(route.query, searchFilter, searchSort, searchContinuation)}
                              className="glass-pill inline-flex items-center gap-2 rounded-xl px-3 py-2 font-semibold text-[var(--ink-primary)] hover:border-[var(--accent-lilac)]"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              Retry
                            </button>
                          </div>
                        ) : loadingMoreSearch ? 'Loading more results...' : ''}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {route.name === 'shorts' && (
              <ShortsView
                shorts={shortsList}
                loading={shortsLoading}
                onRefresh={() => {
                  setShortsLoading(true);
                  api
                    .getShorts(true)
                    .then((r) => setShortsList(r.items))
                    .catch(() => {})
                    .finally(() => setShortsLoading(false));
                }}
                initialShortId={route.shortId}
                onChannel={(ref, name) => navigateTo({ name: 'channel', ref, title: name })}
                onOpenWatch={openVideo}
                onRefreshUserCollections={refreshCollections}
              />
            )}

            {route.name === 'subscriptions' && (
              <SubscriptionsView
                subscriptions={subscriptions}
                feed={subsFeed}
                loading={subsLoading}
                onRefresh={() => loadSubscriptionsFeed(true)}
                onWatch={openVideo}
                onChannel={(ref, name) => navigateTo({ name: 'channel', ref, title: name })}
                onUnsubscribe={async (id) => {
                  await api.unsubscribe(id);
                  refreshCollections();
                  showToast('Unsubscribed');
                }}
                onToggleNotify={async (id, n) => {
                  await api.toggleNotify(id, n);
                  refreshCollections();
                }}
                onWatchLater={handleWatchLater}
                onAddToQueue={handleAddToQueue}
                onSaveToPlaylist={setPlaylistModalVideo}
                onDownload={(vid) => handleDownload(vid, 'video', '1080')}
              />
            )}

            {route.name === 'channel' && (
              <ChannelView
                channelRef={route.ref}
                fallbackName={route.title}
                subscriptions={subscriptions}
                onWatch={openVideo}
                onOpenShort={(id) => openShorts(id)}
                onAddToQueue={handleAddToQueue}
                onWatchLater={handleWatchLater}
                onSaveToPlaylist={setPlaylistModalVideo}
                onDownload={(vid) => handleDownload(vid, 'video', '1080')}
                onRefreshSubscriptions={refreshCollections}
              />
            )}

            {route.name === 'history' && (
              <HistoryView
                items={historyItems}
                onWatch={openVideo}
                onChannel={(ref, name) => navigateTo({ name: 'channel', ref, title: name })}
                onRemove={async (id) => {
                  await api.removeHistoryItem(id);
                  refreshCollections();
                }}
                onClearAll={async () => {
                  await api.clearHistory();
                  refreshCollections();
                  showToast('Watch history cleared');
                }}
              />
            )}

            {route.name === 'playlists' && (
              <PlaylistsView
                playlists={playlists}
                activePlaylistId={route.playlistId}
                onSelectPlaylist={(id) => pushRoute({ name: 'playlists', playlistId: id })}
                onCreatePlaylist={async (name) => {
                  const created = await api.createPlaylist(name);
                  await refreshCollections();
                  pushRoute({ name: 'playlists', playlistId: created.id });
                  showToast(`Created "${name}"`);
                }}
                onDeletePlaylist={async (id) => {
                  await api.deletePlaylist(id);
                  await refreshCollections();
                  pushRoute({ name: 'playlists', playlistId: 'watch-later' });
                  showToast('Playlist deleted');
                }}
                onRemoveItem={async (plId, vidId) => {
                  await api.removeFromPlaylist(plId, vidId);
                  refreshCollections();
                }}
                onWatch={openVideo}
                onPlayAll={(items) => {
                  if (items.length === 0) return;
                  setQueue(items.slice(1));
                  openVideo(items[0]);
                }}
                onChannel={(ref, name) => navigateTo({ name: 'channel', ref, title: name })}
              />
            )}

            {route.name === 'liked' && (
              <LikedView
                items={likedItems}
                onWatch={openVideo}
                onChannel={(ref, name) => navigateTo({ name: 'channel', ref, title: name })}
              />
            )}

            {route.name === 'downloads' && (
              <DownloadsView
                downloads={downloads}
                onDelete={async (id) => {
                  await api.deleteDownload(id);
                  refreshCollections();
                }}
              />
            )}

            {route.name === 'watch' && videoLoading && (
              <div className="mx-auto max-w-[1680px] px-4 py-6 sm:px-6">
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_400px]">
                  <div>
                    <div className="glass-panel flex aspect-video items-center justify-center rounded-2xl bg-black/70">
                      <div className="flex flex-col items-center gap-3">
                        <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-[var(--accent-lilac)]" />
                        <p className="text-xs text-white/75">Loading ad-free stream...</p>
                      </div>
                    </div>
                    <div className="mt-4 h-6 w-2/3 animate-pulse rounded bg-white/10" />
                  </div>
                  <div className="space-y-3">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="glass-surface h-24 animate-pulse rounded-2xl" />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {route.name === 'watch' && !videoLoading && videoError && (
              <div className="mx-auto max-w-2xl px-6 py-16 text-center">
                <div className="glass-panel rounded-3xl p-8">
                  <h2 className="text-lg font-bold">Playback failed</h2>
                  <p className="mt-2 text-sm text-[var(--ink-secondary)]">{videoError}</p>
                  <button
                    type="button"
                    onClick={() => openVideo(route.videoId)}
                    className="mt-4 rounded-full bg-[var(--accent-lilac)] px-5 py-2 text-sm font-bold text-[var(--accent-lilac-ink)]"
                  >
                    Retry
                  </button>
                </div>
              </div>
            )}

            {activeVideo && !videoLoading && !videoError && (
              <div className={route.name === 'watch' ? 'block' : 'contents'}>
                <WatchView
                  video={activeVideo}
                  settings={settings}
                  playlists={playlists}
                  queue={queue}
                  theaterMode={theaterMode}
                  minimized={isMinimized}
                  onToggleTheater={() => setTheaterMode((t) => !t)}
                  onMinimize={() => navigateTo({ name: 'home', cat: category })}
                  onExpandFromMini={() => pushRoute({ name: 'watch', videoId: activeVideo.id })}
                  onCloseMini={() => setActiveVideo(null)}
                  onUpdateSettings={updateSettings}
                  onSelectVideo={openVideo}
                  onChannel={(ref, name) => navigateTo({ name: 'channel', ref, title: name })}
                  onAddToQueue={handleAddToQueue}
                  onReplaceQueue={(items) => {
                    setQueue(items);
                    showToast(`Loaded ${items.length} tracks into queue`);
                  }}
                  onRemoveFromQueue={(id) => setQueue((q) => q.filter((item) => item.id !== id))}
                  onClearQueue={() => setQueue([])}
                  onShuffleQueue={() => setQueue((q) => [...q].sort(() => Math.random() - 0.5))}
                  onOpenPlaylistModal={setPlaylistModalVideo}
                  onDownload={handleDownload}
                  onRefreshUserCollections={refreshCollections}
                />
              </div>
            )}
          </main>
        </div>

        <LinerSettingsModal
          open={settingsOpen}
          initialTab={settingsInitialTab}
          settings={settings}
          account={account}
          affinities={affinities}
          onClose={() => setSettingsOpen(false)}
          onUpdateSettings={updateSettings}
          onUpdateAccount={setAccount}
          onSyncedRefresh={() => {
            refreshCollections();
            loadFeed(category, true, 0, false);
          }}
          onToast={showToast}
        />

        <PlaylistPickerModal
          video={playlistModalVideo}
          playlists={playlists}
          onClose={() => setPlaylistModalVideo(null)}
          onToggleItem={async (plId, vid, exists) => {
            if (exists) {
              await api.removeFromPlaylist(plId, vid.id);
              showToast('Removed from playlist');
            } else {
              await api.addToPlaylist(plId, vid);
              showToast('Saved to playlist');
            }
            refreshCollections();
          }}
          onCreatePlaylist={async (name) => {
            const res = await api.createPlaylist(name);
            if (playlistModalVideo) await api.addToPlaylist(res.id, playlistModalVideo);
            refreshCollections();
            showToast(`Saved to "${name}"`);
          }}
        />

        {/* Official Material Design 3 Mobile Navigation Bar (80dp) */}
        <nav
          aria-label="Mobile navigation"
          className="fixed inset-x-0 bottom-0 z-40 grid h-[80px] grid-cols-5 bg-[var(--md-sys-color-surface-container)] px-1 pb-2 pt-1.5 md:hidden"
        >
          {[
            {
              id: 'home',
              label: 'Home',
              icon: <Home className="h-5 w-5" />,
              active: route.name === 'home' && category !== 'live',
              onClick: () => {
                setCategory('all');
                navigateTo({ name: 'home', cat: 'all' });
              },
            },
            {
              id: 'shorts',
              label: 'Shorts',
              icon: <Flame className="h-5 w-5" />,
              active: route.name === 'shorts',
              onClick: () => navigateTo({ name: 'shorts' }),
            },
            {
              id: 'live',
              label: 'Live',
              icon: <Radio className="h-5 w-5" />,
              active: route.name === 'home' && category === 'live',
              onClick: () => {
                setCategory('live');
                navigateTo({ name: 'home', cat: 'live' });
              },
            },
            {
              id: 'subs',
              label: 'Subs',
              icon: <Tv className="h-5 w-5" />,
              active: route.name === 'subscriptions',
              onClick: () => navigateTo({ name: 'subscriptions' }),
            },
            {
              id: 'library',
              label: 'Library',
              icon: <ListVideo className="h-5 w-5" />,
              active: ['history', 'playlists', 'liked', 'downloads'].includes(route.name),
              onClick: () => navigateTo({ name: 'playlists', playlistId: watchLaterPlaylist?.id || 'watch-later' }),
            },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="flex flex-col items-center justify-center gap-1 text-xs"
            >
              <span
                className={`flex h-8 w-16 items-center justify-center rounded-full transition-colors ${
                  item.active ? 'm3-active-pill' : 'text-[var(--ink-secondary)]'
                }`}
              >
                {item.icon}
              </span>
              <span className={item.active ? 'font-semibold text-[var(--ink-primary)]' : 'font-medium text-[var(--ink-secondary)]'}>
                {item.label}
              </span>
            </button>
          ))}
        </nav>

        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
              className="m3-snackbar fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-[8px] px-4 py-3 text-sm font-medium md:bottom-6"
            >
              {toast}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

const SidebarItem: React.FC<{
  expanded: boolean;
  active: boolean;
  icon: React.ReactNode;
  label: string;
  badge?: number;
  onClick: () => void;
}> = ({ expanded, active, icon, label, badge, onClick }) => {
  if (!expanded) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex w-full flex-col items-center justify-center gap-1 py-1.5 text-[11px]"
      >
        <span
          className={`relative flex h-8 w-14 items-center justify-center rounded-full transition-colors ${
            active ? 'm3-active-pill' : 'text-[var(--ink-secondary)] group-hover:bg-white/8 group-hover:text-[var(--ink-primary)]'
          }`}
        >
          {icon}
        </span>
        <span className={`truncate max-w-[74px] ${active ? 'font-semibold text-[var(--ink-primary)]' : 'font-medium text-[var(--ink-secondary)]'}`}>
          {label}
        </span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex h-12 w-full items-center gap-3 rounded-full px-4 text-sm font-medium transition-colors ${
        active
          ? 'text-[var(--md-on-secondary-container)] font-semibold'
          : 'text-[var(--ink-secondary)] hover:bg-white/[0.06] hover:text-[var(--ink-primary)]'
      }`}
    >
      {active && (
        <motion.span
          layoutId="sidebar-pill"
          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          className="m3-active-pill absolute inset-0 rounded-full"
        />
      )}
      <span className="relative z-10">{icon}</span>
      <span className="relative z-10 flex flex-1 items-center justify-between">
        <span>{label}</span>
        {badge && (
          <span className="font-mono-num rounded-full bg-[var(--md-sys-color-primary)] px-2 py-0.5 text-[11px] font-bold text-[var(--md-sys-color-on-primary)]">
            {badge}
          </span>
        )}
      </span>
    </button>
  );
};

const DrawerItem: React.FC<{ icon: React.ReactNode; label: string; onClick: () => void }> = ({
  icon,
  label,
  onClick,
}) => (
  <button
    type="button"
    onClick={onClick}
    className="flex h-12 w-full items-center gap-3 rounded-full px-4 text-left text-sm font-medium hover:bg-white/10"
  >
    <span className="text-[var(--ink-secondary)]">{icon}</span>
    <span>{label}</span>
  </button>
);

export default App;
