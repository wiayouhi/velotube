import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
const DATA_DIR = path.resolve(process.cwd(), 'data');
export const DOWNLOADS_DIR = path.resolve(process.cwd(), 'downloads');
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
`);
// Seed system playlist: Watch later
const nowIso = new Date().toISOString();
db.prepare(`
  INSERT OR IGNORE INTO playlists (id, name, description, is_system, created_at)
  VALUES ('watch-later', 'Watch later', 'Saved videos to watch anytime', 1, ?)
`).run(nowIso);
// Seed default settings
const defaultSettings = {
    theme: 'dark',
    sponsorBlock: 'true',
    ambientMode: 'true',
    autoplay: 'true',
    defaultQuality: '1080',
    pauseHistory: 'false',
};
const insertSetting = db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`);
for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
}
// Seed starter subscriptions only if subscriptions table is empty (first run)
const subCount = db.prepare(`SELECT COUNT(*) AS c FROM subscriptions`).get();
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
            channel_id: 'UC2C_jShtL725hvbm1arSV9w',
            channel_name: 'CGP Grey',
            channel_handle: '@CGPGrey',
            channel_avatar: '',
            subscriber_count: 6600000,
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
    INSERT OR IGNORE INTO subscriptions (channel_id, channel_name, channel_handle, channel_avatar, subscriber_count, notify, subscribed_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `);
    for (const s of starterSubs) {
        insertSub.run(s.channel_id, s.channel_name, s.channel_handle, s.channel_avatar, s.subscriber_count, nowIso);
    }
}
export function getSettingsObject() {
    const rows = db.prepare(`SELECT key, value FROM settings`).all();
    const map = new Map(rows.map((r) => [r.key, r.value]));
    return {
        theme: (map.get('theme') === 'light' ? 'light' : 'dark'),
        sponsorBlock: map.get('sponsorBlock') !== 'false',
        ambientMode: map.get('ambientMode') !== 'false',
        autoplay: map.get('autoplay') !== 'false',
        defaultQuality: map.get('defaultQuality') || '1080',
        pauseHistory: map.get('pauseHistory') === 'true',
    };
}
