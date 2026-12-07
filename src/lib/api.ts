import type {
  VideoItem,
  VideoDetails,
  CommentItem,
  SubscriptionItem,
  Playlist,
  DownloadItem,
  AppSettings,
  ChannelProfile,
  FeedResponse,
  AccountSession,
  DailyMix,
} from '../types';

let sessionReady: Promise<void> | null = null;

function ensureSession(): Promise<void> {
  if (!sessionReady) {
    sessionReady = fetch('/api/session', { credentials: 'same-origin' })
      .then((res) => {
        if (!res.ok) throw new Error(`Session setup failed (${res.status})`);
      })
      .catch((error) => {
        sessionReady = null;
        throw error;
      });
  }
  return sessionReady;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  await ensureSession();
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json();
}

export const api = {
  getFeed: (category: string, refresh = false, page = 0) =>
    request<FeedResponse>(
      `/api/feed?category=${encodeURIComponent(category)}&refresh=${refresh}&page=${page}`
    ),
  getShorts: (refresh = false) =>
    request<{ items: VideoItem[] }>(`/api/shorts?refresh=${refresh}`),
  suggest: (q: string) =>
    request<{ suggestions: string[]; history: string[] }>(`/api/suggest?q=${encodeURIComponent(q)}`),
  search: (q: string, filter = 'all', sort = 'relevance', continuation?: string) =>
    request<{ items: VideoItem[]; query: string; continuation: string | null; source?: string }>(
      `/api/search?q=${encodeURIComponent(q)}&filter=${filter}&sort=${sort}${
        continuation ? `&continuation=${encodeURIComponent(continuation)}` : ''
      }`
    ),
  getVideo: (id: string) => request<VideoDetails>(`/api/video/${encodeURIComponent(id)}`),
  getVideoMix: (id: string) => request<{ items: VideoItem[] }>(`/api/video/${encodeURIComponent(id)}/mix`),
  getComments: (id: string, cursor?: string, sort: 'top' | 'newest' = 'top') =>
    request<{ comments: CommentItem[]; nextCursor: string | null }>(
      `/api/video/${encodeURIComponent(id)}/comments?sort=${sort}${
        cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
      }`
    ),
  postComment: (id: string, text: string, author?: string) =>
    request<{ comment: CommentItem }>(`/api/video/${encodeURIComponent(id)}/comments`, {
      method: 'POST',
      body: JSON.stringify({ text, author }),
    }),
  getChannel: (ref: string) => request<ChannelProfile>(`/api/channel/${encodeURIComponent(ref)}`),

  recordAffinity: (payload: {
    action: 'hide' | 'block_channel' | 'watch_complete';
    videoId?: string;
    channelName?: string;
    title?: string;
  }) => request<{ ok: boolean }>('/api/affinity', { method: 'POST', body: JSON.stringify(payload) }),
  getAffinities: () => request<{ affinities: { key: string; kind: string; label: string; score: number }[] }>('/api/affinity'),

  getMixes: () => request<{ mixes: DailyMix[] }>('/api/mixes'),
  clearCache: () => request<{ ok: boolean }>('/api/cache/clear', { method: 'POST' }),

  getAccount: () => request<{ account: AccountSession }>('/api/account'),
  getAccounts: () => request<{ users: { id: string; email: string; name: string; handle: string }[]; current: AccountSession }>('/api/accounts'),
  switchGuest: () => request<{ account: AccountSession }>('/api/account/switch-guest', { method: 'POST' }),
  registerLocal: (email: string, password: string, name?: string) =>
    request<{ account: AccountSession }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    }),
  loginLocal: (email: string, password: string) =>
    request<{ account: AccountSession }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  updateProfile: (payload: { email?: string; password?: string; name?: string }) =>
    request<{ account: AccountSession }>('/api/account/update', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  browserSync: (browser: 'firefox' | 'chrome' | 'edge') =>
    request<{ ok: boolean; message: string; account: AccountSession }>('/api/account/browser-sync', {
      method: 'POST',
      body: JSON.stringify({ browser }),
    }),
  saveYouTubeCookies: (cookies: string) =>
    request<{
      account: AccountSession;
      hasSapisid: boolean;
      synced: { historyCount: number; subsCount: number };
    }>('/api/account/cookies', {
      method: 'POST',
      body: JSON.stringify({ cookies }),
    }),
  syncAccount: () =>
    request<{
      account: AccountSession;
      synced: { historyCount?: number; subsCount?: number; refreshedFeed?: boolean };
    }>('/api/account/sync', { method: 'POST' }),
  logoutAccount: () => request<{ account: AccountSession }>('/api/account/logout', { method: 'POST' }),

  getSubscriptions: () => request<{ subscriptions: SubscriptionItem[] }>('/api/subscriptions'),
  getSubscriptionsFeed: (refresh = false) =>
    request<{ items: VideoItem[] }>(`/api/subscriptions/feed?refresh=${refresh}`),
  subscribe: (sub: {
    channelId: string;
    channelName: string;
    channelHandle?: string;
    channelAvatar?: string;
    subscriberCount?: number;
  }) => request<{ subscribed: boolean }>('/api/subscriptions', { method: 'POST', body: JSON.stringify(sub) }),
  unsubscribe: (channelId: string) =>
    request<{ subscribed: boolean }>(`/api/subscriptions/${encodeURIComponent(channelId)}`, {
      method: 'DELETE',
    }),
  toggleNotify: (channelId: string, notify: boolean) =>
    request<{ ok: boolean }>(`/api/subscriptions/${encodeURIComponent(channelId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ notify }),
    }),

  getHistory: () => request<{ items: VideoItem[] }>('/api/history'),
  recordHistory: (item: Partial<VideoItem> & { id: string; title: string; progressSeconds: number }) =>
    request<{ ok: boolean }>('/api/history', { method: 'POST', body: JSON.stringify(item) }),
  removeHistoryItem: (id: string) =>
    request<{ ok: boolean }>(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  clearHistory: () => request<{ ok: boolean }>('/api/history', { method: 'DELETE' }),

  getLikes: () => request<{ items: VideoItem[] }>('/api/likes'),
  setLikeStatus: (payload: {
    id: string;
    status: 'like' | 'dislike' | null;
    title?: string;
    channelId?: string;
    channelName?: string;
    thumbnail?: string;
    duration?: number;
  }) => request<{ status: 'like' | 'dislike' | null }>('/api/likes', { method: 'POST', body: JSON.stringify(payload) }),

  getPlaylists: () => request<{ playlists: Playlist[] }>('/api/playlists'),
  createPlaylist: (name: string, description = '') =>
    request<{ id: string; name: string }>('/api/playlists', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    }),
  deletePlaylist: (id: string) => request<{ ok: boolean }>(`/api/playlists/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  addToPlaylist: (playlistId: string, video: VideoItem) =>
    request<{ ok: boolean }>(`/api/playlists/${encodeURIComponent(playlistId)}/items`, {
      method: 'POST',
      body: JSON.stringify({ video }),
    }),
  removeFromPlaylist: (playlistId: string, videoId: string) =>
    request<{ ok: boolean }>(
      `/api/playlists/${encodeURIComponent(playlistId)}/items/${encodeURIComponent(videoId)}`,
      { method: 'DELETE' }
    ),

  getDownloads: () => request<{ downloads: DownloadItem[] }>('/api/downloads'),
  startDownload: (payload: {
    videoId: string;
    title: string;
    channelName: string;
    thumbnail: string;
    mode: 'video' | 'audio';
    quality?: string;
  }) => request<{ id: string }>('/api/downloads', { method: 'POST', body: JSON.stringify(payload) }),
  deleteDownload: (id: string) => request<{ ok: boolean }>(`/api/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getSettings: () => request<{ settings: AppSettings }>('/api/settings'),
  updateSettings: (updates: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>('/api/settings', { method: 'PATCH', body: JSON.stringify(updates) }),
};

export function proxyStreamUrl(rawUrl: string, videoId?: string, formatId?: string): string {
  const params = new URLSearchParams({ url: rawUrl });
  if (videoId && formatId) {
    params.set('videoId', videoId);
    params.set('itag', formatId);
  }
  return `/api/stream?${params.toString()}`;
}

export function proxyAudioUrl(videoId: string, formatId: string): string {
  const params = new URLSearchParams({ videoId, itag: formatId });
  return `/api/audio?${params.toString()}`;
}

export function proxyHlsUrl(rawUrl: string): string {
  if (rawUrl.startsWith('/api/hls/')) return rawUrl;
  return `/api/hls?url=${encodeURIComponent(rawUrl)}`;
}

export function proxySubtitleUrl(rawUrl: string): string {
  return `/api/subtitle?url=${encodeURIComponent(rawUrl)}`;
}
