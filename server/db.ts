import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const DOWNLOADS_DIR = path.resolve(process.cwd(), 'downloads');
export const COOKIES_FILE = path.join(DATA_DIR, 'youtube_cookies.txt');
const accountSessionContext = new AsyncLocalStorage<string>();
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'velotube.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS video_cache (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_name TEXT NOT NULL,
    channel_handle TEXT DEFAULT '',
    channel_avatar TEXT DEFAULT '',
    thumbnail TEXT NOT NULL,
    duration INTEGER DEFAULT 0,
    duration_text TEXT DEFAULT '',
    view_count INTEGER DEFAULT 0,
    upload_date TEXT DEFAULT '',
    category TEXT DEFAULT 'all',
    is_short INTEGER DEFAULT 0,
    is_live INTEGER DEFAULT 0,
    description TEXT DEFAULT '',
    like_count INTEGER DEFAULT 0,
    subscriber_count INTEGER DEFAULT 0,
    tags_json TEXT DEFAULT '[]',
    chapters_json TEXT DEFAULT '[]',
    subtitles_json TEXT DEFAULT '[]',
    formats_json TEXT DEFAULT '{}',
    related_json TEXT DEFAULT '[]',
    details_expires_at INTEGER DEFAULT 0,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS feed_queries (
    query_key TEXT PRIMARY KEY,
    video_ids_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS subscriptions (
    channel_id TEXT PRIMARY KEY,
    channel_name TEXT NOT NULL,
    channel_handle TEXT DEFAULT '',
    channel_avatar TEXT DEFAULT '',
    subscriber_count INTEGER DEFAULT 0,
    notify INTEGER DEFAULT 1,
    subscribed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS watch_history (
    video_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_name TEXT NOT NULL,
    thumbnail TEXT NOT NULL,
    duration INTEGER DEFAULT 0,
    progress_seconds INTEGER DEFAULT 0,
    is_short INTEGER DEFAULT 0,
    watched_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS likes (
    video_id TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('like', 'dislike')),
    title TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_name TEXT NOT NULL,
    thumbnail TEXT NOT NULL,
    duration INTEGER DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS playlists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    is_system INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS playlist_items (
    playlist_id TEXT NOT NULL,
    video_id TEXT NOT NULL,
    title TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_name TEXT NOT NULL,
    thumbnail TEXT NOT NULL,
    duration INTEGER DEFAULT 0,
    position INTEGER NOT NULL,
    added_at TEXT NOT NULL,
    PRIMARY KEY (playlist_id, video_id),
    FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS local_comments (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL,
    author TEXT NOT NULL,
    text TEXT NOT NULL,
    likes INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS search_history (
    query TEXT PRIMARY KEY,
    searched_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS downloads (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL,
    title TEXT NOT NULL,
    channel_name TEXT NOT NULL,
    thumbnail TEXT NOT NULL,
    format_label TEXT NOT NULL,
    file_name TEXT DEFAULT '',
    file_size INTEGER DEFAULT 0,
    status TEXT NOT NULL,
    progress REAL DEFAULT 0,
    error TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_affinity (
    key TEXT PRIMARY KEY,
    kind TEXT NOT NULL, -- 'topic' | 'channel' | 'blocked_channel' | 'hidden_video'
    label TEXT NOT NULL,
    score REAL DEFAULT 1,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS account_session (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_key TEXT NOT NULL UNIQUE,
    mode TEXT DEFAULT 'guest', -- 'guest' | 'local_account' | 'google_oauth' | 'youtube_cookies'
    name TEXT DEFAULT 'Guest',
    handle TEXT DEFAULT '@guest',
    email TEXT DEFAULT '',
    avatar TEXT DEFAULT '',
    google_client_id TEXT DEFAULT '',
    oauth_token TEXT DEFAULT '',
    cookie_header TEXT DEFAULT '',
    synced_at TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    handle TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

// Ensure new columns exist on account_session
try {
  db.exec(`ALTER TABLE account_session ADD COLUMN handle TEXT DEFAULT '@guest'`);
} catch {}
try {
  db.exec(`ALTER TABLE account_session ADD COLUMN refresh_token TEXT DEFAULT ''`);
} catch {}
try {
  db.exec(`ALTER TABLE account_session ADD COLUMN session_key TEXT NOT NULL DEFAULT 'default'`);
} catch {}

const accountSessionSchema = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'account_session'`).get() as
  | { sql: string }
  | undefined;
if (accountSessionSchema && /CHECK\s*\(\s*id\s*=\s*1\s*\)/i.test(accountSessionSchema.sql)) {
  db.exec(`
    CREATE TABLE account_session_v2 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_key TEXT NOT NULL UNIQUE,
      mode TEXT DEFAULT 'guest',
      name TEXT DEFAULT 'Guest',
      handle TEXT DEFAULT '@guest',
      email TEXT DEFAULT '',
      avatar TEXT DEFAULT '',
      google_client_id TEXT DEFAULT '',
      oauth_token TEXT DEFAULT '',
      refresh_token TEXT DEFAULT '',
      cookie_header TEXT DEFAULT '',
      synced_at TEXT DEFAULT ''
    );
    INSERT INTO account_session_v2 (
      id, session_key, mode, name, handle, email, avatar, google_client_id,
      oauth_token, refresh_token, cookie_header, synced_at
    )
    SELECT id, COALESCE(NULLIF(session_key, ''), 'default'), mode, name, handle, email, avatar,
      google_client_id, oauth_token, refresh_token, cookie_header, synced_at
    FROM account_session;
    DROP TABLE account_session;
    ALTER TABLE account_session_v2 RENAME TO account_session;
  `);
}

// Add account_key scoping to affinity & search_history so Guest and signed-in accounts don't pollute each other
try { db.exec(`ALTER TABLE user_affinity ADD COLUMN account_key TEXT DEFAULT 'guest'`); } catch {}
try { db.exec(`ALTER TABLE search_history ADD COLUMN account_key TEXT DEFAULT 'guest'`); } catch {}

const searchHistoryColumns = db.prepare(`PRAGMA table_info(search_history)`).all() as { name: string; pk: number }[];
if (searchHistoryColumns.filter((column) => column.pk > 0).length < 2) {
  db.exec(`
    CREATE TABLE search_history_v2 (
      account_key TEXT NOT NULL DEFAULT 'guest',
      query TEXT NOT NULL,
      searched_at TEXT NOT NULL,
      PRIMARY KEY (account_key, query)
    );
    INSERT OR IGNORE INTO search_history_v2 (account_key, query, searched_at)
    SELECT account_key, query, searched_at FROM search_history;
    DROP TABLE search_history;
    ALTER TABLE search_history_v2 RENAME TO search_history;
  `);
}

// Migrate subscriptions, watch_history, likes to composite PRIMARY KEY (account_key, ...)
function ensureAccountScopedTable(tableName: 'subscriptions' | 'watch_history' | 'likes') {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as { name: string }[];
  if (cols.some((c) => c.name === 'account_key')) return;

  if (tableName === 'subscriptions') {
    db.exec(`
      CREATE TABLE subscriptions_v2 (
        account_key TEXT NOT NULL DEFAULT 'guest',
        channel_id TEXT NOT NULL,
        channel_name TEXT NOT NULL,
        channel_handle TEXT DEFAULT '',
        channel_avatar TEXT DEFAULT '',
        subscriber_count INTEGER DEFAULT 0,
        notify INTEGER DEFAULT 1,
        subscribed_at TEXT NOT NULL,
        PRIMARY KEY (account_key, channel_id)
      );
      INSERT INTO subscriptions_v2 (account_key, channel_id, channel_name, channel_handle, channel_avatar, subscriber_count, notify, subscribed_at)
      SELECT 'guest', channel_id, channel_name, channel_handle, channel_avatar, subscriber_count, notify, subscribed_at FROM subscriptions;
      DROP TABLE subscriptions;
      ALTER TABLE subscriptions_v2 RENAME TO subscriptions;
    `);
  } else if (tableName === 'watch_history') {
    db.exec(`
      CREATE TABLE watch_history_v2 (
        account_key TEXT NOT NULL DEFAULT 'guest',
        video_id TEXT NOT NULL,
        title TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        channel_name TEXT NOT NULL,
        thumbnail TEXT NOT NULL,
        duration INTEGER DEFAULT 0,
        progress_seconds INTEGER DEFAULT 0,
        is_short INTEGER DEFAULT 0,
        watched_at TEXT NOT NULL,
        PRIMARY KEY (account_key, video_id)
      );
      INSERT INTO watch_history_v2 (account_key, video_id, title, channel_id, channel_name, thumbnail, duration, progress_seconds, is_short, watched_at)
      SELECT 'guest', video_id, title, channel_id, channel_name, thumbnail, duration, progress_seconds, is_short, watched_at FROM watch_history;
      DROP TABLE watch_history;
      ALTER TABLE watch_history_v2 RENAME TO watch_history;
    `);
  } else if (tableName === 'likes') {
    db.exec(`
      CREATE TABLE likes_v2 (
        account_key TEXT NOT NULL DEFAULT 'guest',
        video_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('like', 'dislike')),
        title TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        channel_name TEXT NOT NULL,
        thumbnail TEXT NOT NULL,
        duration INTEGER DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (account_key, video_id)
      );
      INSERT INTO likes_v2 (account_key, video_id, status, title, channel_id, channel_name, thumbnail, duration, updated_at)
      SELECT 'guest', video_id, status, title, channel_id, channel_name, thumbnail, duration, updated_at FROM likes;
      DROP TABLE likes;
      ALTER TABLE likes_v2 RENAME TO likes;
    `);
  }
}

ensureAccountScopedTable('subscriptions');
ensureAccountScopedTable('watch_history');
ensureAccountScopedTable('likes');
try { db.exec(`ALTER TABLE playlists ADD COLUMN account_key TEXT DEFAULT 'guest'`); } catch {}

// Clear stale feed cache on startup upgrade
db.exec(`DELETE FROM feed_queries; DELETE FROM user_affinity WHERE label LIKE '%illit%';`);

const nowIso = new Date().toISOString();
db.prepare(`
  INSERT OR IGNORE INTO playlists (id, name, description, is_system, created_at, account_key)
  VALUES ('watch-later', 'Watch later', 'Saved videos to watch anytime', 1, ?, 'guest')
`).run(nowIso);

db.prepare(`
  INSERT OR IGNORE INTO account_session (session_key, mode, name) VALUES ('default', 'guest', 'Guest')
`).run();

const defaultSettings: Record<string, string> = {
  theme: 'dark',
  accentColor: 'crimson',
  sponsorBlock: 'true',
  ambientMode: 'true',
  autoplay: 'true',
  backgroundPlay: 'true',
  defaultQuality: 'auto',
  pauseHistory: 'false',
};
const insertSetting = db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`);
for (const [k, v] of Object.entries(defaultSettings)) {
  insertSetting.run(k, v);
}

const subCount = db.prepare(`SELECT COUNT(*) AS c FROM subscriptions WHERE account_key = 'guest'`).get() as { c: number };
if (subCount.c === 0) {
  const starterSubs = [
    {
      channel_id: 'UCXuqSBlHAE6Xw-yeJA0Tunw',
      channel_name: 'Linus Tech Tips',
      channel_handle: '@LinusTechTips',
      channel_avatar: '',
      subscriber_count: 16200000,
    },
    {
      channel_id: 'UCBJycsmduvYEL83R_U4JriQ',
      channel_name: 'Marques Brownlee',
      channel_handle: '@mkbhd',
      channel_avatar: '',
      subscriber_count: 19800000,
    },
    {
      channel_id: 'UCSJ4gkVC6NrvII8umztf0Ow',
      channel_name: 'Lofi Girl',
      channel_handle: '@LofiGirl',
      channel_avatar: '',
      subscriber_count: 14800000,
    },
    {
      channel_id: 'UCsXVk37bltHxD1rDPwtNM8Q',
      channel_name: 'Kurzgesagt – In a Nutshell',
      channel_handle: '@kurzgesagt',
      channel_avatar: '',
      subscriber_count: 23500000,
    },
    {
      channel_id: 'UCVHFbqXqoYvEWM1Ddxl0QDg',
      channel_name: 'Fireship',
      channel_handle: '@Fireship',
      channel_avatar: '',
      subscriber_count: 3600000,
    },
  ];
  const insertSub = db.prepare(`
    INSERT OR IGNORE INTO subscriptions (account_key, channel_id, channel_name, channel_handle, channel_avatar, subscriber_count, notify, subscribed_at)
    VALUES ('guest', ?, ?, ?, ?, ?, 1, ?)
  `);
  for (const s of starterSubs) {
    insertSub.run(s.channel_id, s.channel_name, s.channel_handle, s.channel_avatar, s.subscriber_count, nowIso);
  }
}

export function getActiveAccountKey(): string {
  const sessionId = getCurrentAccountSessionId();
  ensureAccountSession(sessionId);
  const row = db.prepare(`SELECT mode, email FROM account_session WHERE session_key = ?`).get(sessionId) as
    | { mode: string; email: string }
    | undefined;
  if (!row || row.mode === 'guest') return sessionId === 'default' ? 'guest' : `guest:${sessionId}`;
  return row.email || row.mode || 'default';
}

export function getCurrentAccountSessionId(): string {
  return accountSessionContext.getStore() || 'default';
}

export function runWithAccountSession<T>(sessionId: string, callback: () => T): T {
  return accountSessionContext.run(sessionId, callback);
}

export function ensureAccountSession(sessionId = getCurrentAccountSessionId()): void {
  db.prepare(`INSERT OR IGNORE INTO account_session (session_key, mode, name) VALUES (?, 'guest', 'Guest')`).run(sessionId);
}

export function getSessionCookiesFile(): string {
  const sessionId = getCurrentAccountSessionId();
  if (sessionId === 'default') return COOKIES_FILE;
  const suffix = crypto.createHash('sha256').update(sessionId).digest('hex').slice(0, 24);
  return path.join(DATA_DIR, `youtube_cookies_${suffix}.txt`);
}

export function ensureAccountWatchLater(acctKey: string) {
  const id = acctKey === 'guest' ? 'watch-later' : `watch-later:${acctKey}`;
  db.prepare(`
    INSERT OR IGNORE INTO playlists (id, name, description, is_system, created_at, account_key)
    VALUES (?, 'Watch later', 'Saved videos to watch anytime', 1, ?, ?)
  `).run(id, new Date().toISOString(), acctKey);
}

export function getSettingsObject() {
  const rows = db.prepare(`SELECT key, value FROM settings`).all() as { key: string; value: string }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    theme: (map.get('theme') === 'light' ? 'light' : 'dark') as 'dark' | 'light',
    accentColor: map.get('accentColor') || 'crimson',
    sponsorBlock: map.get('sponsorBlock') !== 'false',
    ambientMode: map.get('ambientMode') !== 'false',
    autoplay: map.get('autoplay') !== 'false',
    backgroundPlay: map.get('backgroundPlay') !== 'false',
    defaultQuality: map.get('defaultQuality') || 'auto',
    pauseHistory: map.get('pauseHistory') === 'true',
  };
}

export function recordAffinity(kind: 'topic' | 'channel' | 'blocked_channel' | 'hidden_video', idKey: string, label: string, delta: number) {
  const acctKey = getActiveAccountKey();
  const fullKey = `${acctKey}:${kind}:${idKey}`;
  db.prepare(`
    INSERT INTO user_affinity (key, kind, label, score, updated_at, account_key)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      score = MAX(-50, MIN(30, user_affinity.score + excluded.score)),
      label = excluded.label,
      updated_at = excluded.updated_at
  `).run(fullKey, kind, label, delta, Date.now(), acctKey);
}

export function extractKeywordsFromTitle(title: string): string[] {
  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'have', 'what', 'when', 'where',
    'how', 'why', 'official', 'video', 'music', 'audio', 'live', '2025', '2026', 'full', 'new',
  ]);
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w))
    .slice(0, 4);
}
