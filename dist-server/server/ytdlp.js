import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { db, DOWNLOADS_DIR, getActiveAccountKey, getSessionCookiesFile } from './db.js';
import { innertubeChannelFast, innertubeComments, innertubeLiveFeed, innertubeMusicHome, innertubeNext, innertubePersonalizedHome, innertubePlayer, innertubeSearch, innertubeShortsFeed, } from './innertube.js';
const YTDLP_CANDIDATES = [
    process.env.YTDLP_PATH || '',
    'C:\\Users\\daung\\AppData\\Local\\Programs\\Python\\Python313\\Scripts\\yt-dlp.exe',
    'yt-dlp',
].filter(Boolean);
export function resolveYtDlpPath() {
    for (const candidate of YTDLP_CANDIDATES) {
        if (candidate === 'yt-dlp')
            return candidate;
        if (fs.existsSync(candidate))
            return candidate;
    }
    return 'yt-dlp';
}
export const YTDLP_BIN = resolveYtDlpPath();
function getCookieArgs() {
    const cookiesFile = getSessionCookiesFile();
    return fs.existsSync(cookiesFile) ? ['--cookies', cookiesFile] : [];
}
function runYtDlpJson(args, timeoutMs = 45000) {
    return new Promise((resolve, reject) => {
        const finalArgs = [...getCookieArgs(), ...args];
        const proc = spawn(YTDLP_BIN, finalArgs, {
            windowsHide: true,
            env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => {
            proc.kill('SIGTERM');
            reject(new Error(`yt-dlp timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        proc.stdout.on('data', (chunk) => {
            stdout += chunk.toString('utf8');
        });
        proc.stderr.on('data', (chunk) => {
            stderr += chunk.toString('utf8');
        });
        proc.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
        });
        proc.on('close', (code) => {
            clearTimeout(timer);
            if (!stdout.trim()) {
                reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
                return;
            }
            try {
                resolve(JSON.parse(stdout));
            }
            catch (e) {
                const lines = stdout
                    .trim()
                    .split(/\r?\n/)
                    .filter(Boolean);
                for (let i = lines.length - 1; i >= 0; i--) {
                    try {
                        resolve(JSON.parse(lines[i]));
                        return;
                    }
                    catch {
                        // continue
                    }
                }
                reject(new Error(`Failed to parse yt-dlp JSON: ${e.message}`));
            }
        });
    });
}
const YTDLP_FORMAT_CACHE_MS = 20 * 60 * 1000;
const ytDlpFormatCache = new Map();
const ytDlpFormatJobs = new Map();
async function getYtDlpFormats(videoId) {
    const cached = ytDlpFormatCache.get(videoId);
    if (cached && cached.expiresAt > Date.now())
        return cached.formats;
    const existingJob = ytDlpFormatJobs.get(videoId);
    if (existingJob)
        return existingJob;
    const job = runYtDlpJson(['--dump-single-json', '--no-warnings', '--no-playlist', `https://www.youtube.com/watch?v=${videoId}`], 60000)
        .then((raw) => {
        const formats = Array.isArray(raw?.formats) ? raw.formats : [];
        ytDlpFormatCache.set(videoId, { expiresAt: Date.now() + YTDLP_FORMAT_CACHE_MS, formats });
        return formats;
    })
        .finally(() => ytDlpFormatJobs.delete(videoId));
    ytDlpFormatJobs.set(videoId, job);
    return job;
}
export async function getYtDlpStreamSource(videoId, formatId) {
    const formats = await getYtDlpFormats(videoId);
    const format = formats.find((item) => String(item.format_id) === formatId && typeof item.url === 'string');
    if (!format)
        throw new Error('Requested yt-dlp format is unavailable for this video.');
    const headers = {};
    for (const [name, value] of Object.entries(format.http_headers || {})) {
        if (typeof value === 'string')
            headers[name] = value;
    }
    return {
        url: format.url,
        headers,
        ext: String(format.ext || ''),
        vcodec: String(format.vcodec || 'none'),
        acodec: String(format.acodec || 'none'),
        height: Number(format.height || 0),
        width: Number(format.width || 0),
        bitrate: Number(format.tbr || format.abr || 0),
    };
}
export function selectYtDlpLiveHls(formats) {
    const hlsFormats = formats.filter((format) => format.url && String(format.protocol || '').includes('m3u8'));
    const videoFormats = hlsFormats
        .filter((format) => format.vcodec && format.vcodec !== 'none' && Number(format.height || 0) > 0)
        .sort((a, b) => Number(b.height || 0) - Number(a.height || 0));
    const audioFormats = hlsFormats
        .filter((format) => format.vcodec === 'none')
        .sort((a, b) => {
        const score = (format) => {
            const note = String(format.format_note || '').toLowerCase();
            return (note.includes('high') ? 1000000 : note.includes('low') ? 0 : 500000) + Number(format.abr || format.tbr || 0);
        };
        return score(b) - score(a);
    });
    if (videoFormats.length === 0 || audioFormats.length === 0)
        return null;
    return {
        videoFormatIds: videoFormats.map((format) => String(format.format_id)),
        audioFormatId: String(audioFormats[0].format_id),
    };
}
export async function getYtDlpLiveHls(videoId) {
    return selectYtDlpLiveHls(await getYtDlpFormats(videoId));
}
export function getYtDlpLiveHlsMasterUrl(videoId, selection) {
    const params = new URLSearchParams({ videoId, audioItag: selection.audioFormatId });
    for (const formatId of selection.videoFormatIds)
        params.append('videoItag', formatId);
    return `/api/hls/master?${params.toString()}`;
}
export function formatDuration(seconds) {
    if (!seconds || seconds <= 0 || !Number.isFinite(seconds))
        return '';
    const s = Math.floor(seconds);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    if (hrs > 0) {
        return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${mins}:${String(secs).padStart(2, '0')}`;
}
function pickBestThumbnail(entry, id) {
    if (Array.isArray(entry.thumbnails) && entry.thumbnails.length > 0) {
        const sorted = [...entry.thumbnails]
            .filter((t) => t.url && !String(t.url).includes('.webp'))
            .sort((a, b) => (b.width || 0) - (a.width || 0));
        if (sorted[0]?.url)
            return sorted[0].url;
        return entry.thumbnails[entry.thumbnails.length - 1].url;
    }
    if (entry.thumbnail)
        return entry.thumbnail;
    return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}
export function normalizeEntry(entry, category = 'all') {
    if (!entry || !entry.id)
        return null;
    const id = String(entry.id);
    if (entry._type === 'channel' || entry._type === 'playlist' || id.startsWith('UC')) {
        return null;
    }
    const duration = Number(entry.duration || 0);
    const url = String(entry.url || entry.webpage_url || '');
    const isShort = url.includes('/shorts/') ||
        (duration > 0 && duration <= 62 && Boolean(entry.aspect_ratio && entry.aspect_ratio < 0.8));
    return {
        id,
        title: String(entry.title || 'Untitled video'),
        channelId: String(entry.channel_id || entry.uploader_id || 'unknown'),
        channelName: String(entry.channel || entry.uploader || entry.playlist_uploader || 'Unknown creator'),
        channelHandle: String(entry.uploader_id || ''),
        channelAvatar: '',
        thumbnail: pickBestThumbnail(entry, id),
        duration,
        durationText: entry.duration_string || formatDuration(duration),
        viewCount: Number(entry.view_count || 0),
        uploadDate: String(entry.upload_date || entry.timestamp || ''),
        category,
        isShort,
        isLive: Boolean(entry.is_live || entry.live_status === 'is_live'),
    };
}
export function upsertVideosToCache(videos) {
    const now = Date.now();
    const stmt = db.prepare(`
    INSERT INTO video_cache (
      id, title, channel_id, channel_name, channel_handle, channel_avatar,
      thumbnail, duration, duration_text, view_count, upload_date, category,
      is_short, is_live, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      channel_id = CASE WHEN excluded.channel_id != 'unknown' THEN excluded.channel_id ELSE video_cache.channel_id END,
      channel_name = CASE WHEN excluded.channel_name != 'Unknown creator' THEN excluded.channel_name ELSE video_cache.channel_name END,
      channel_handle = CASE WHEN excluded.channel_handle != '' THEN excluded.channel_handle ELSE video_cache.channel_handle END,
      channel_avatar = CASE WHEN excluded.channel_avatar != '' THEN excluded.channel_avatar ELSE video_cache.channel_avatar END,
      thumbnail = excluded.thumbnail,
      duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE video_cache.duration END,
      duration_text = CASE WHEN excluded.duration_text != '' THEN excluded.duration_text ELSE video_cache.duration_text END,
      view_count = CASE WHEN excluded.view_count > 0 THEN excluded.view_count ELSE video_cache.view_count END,
      upload_date = CASE WHEN excluded.upload_date != '' THEN excluded.upload_date ELSE video_cache.upload_date END,
      category = excluded.category,
      is_short = excluded.is_short,
      is_live = excluded.is_live,
      updated_at = excluded.updated_at
  `);
    for (const v of videos) {
        stmt.run(v.id, v.title, v.channelId, v.channelName, v.channelHandle || '', v.channelAvatar || '', v.thumbnail, v.duration || 0, v.durationText || formatDuration(v.duration || 0), v.viewCount || 0, v.uploadDate || '', v.category || 'all', v.isShort ? 1 : 0, v.isLive ? 1 : 0, now);
    }
}
const CATEGORY_QUERIES = {
    all: ['4k documentary cinema', 'tech review 2026', 'lofi chill beats mix', 'science explained animation'],
    trending: ['trending viral video 2026', 'popular music video 2026', 'most viewed tech 2026'],
    tech: ['programming software engineering documentary', 'new hardware laptop review 2026', 'ai engineering'],
    music: ['official music video 2026', 'lofi chill beats mix', 'live concert session 4k'],
    design: ['ui ux design craft architecture', 'motion graphics 3d breakdown', 'product design'],
    gaming: ['indie game showcase trailer 4k', 'speedrun world record documentary', 'esports highlights'],
    science: ['space astronomy documentary 4k', 'physics animation explained', 'nature 4k wildlife'],
    podcasts: ['deep tech founder podcast interview', 'long form conversation', 'joe rogan lex fridman'],
    thai: ['เพลงใหม่ล่าสุด 2026', 'รีวิวไอที ไทย', 'podcast ไทย'],
    news: ['world news documentary 2026', 'ข่าววันนี้ ล่าสุด'],
    sports: ['sports highlights 4k 2026', 'football premier league highlights'],
    shorts: ['youtube shorts science tech satisfying'],
};
const FEED_TTL_MS = 1000 * 60 * 15; // 15 minutes
/**
 * Multi-engine Feed Loader:
 * 1. Uses Innertube (WEB + WEB_REMIX) in <1s returning 35-50 videos & real Music shelves
 * 2. Falls back to yt-dlp automatically if Innertube errors
 */
export async function getFeedVideos(category = 'all', refresh = false, page = 0) {
    const key = `feed:${category}:p${page}`;
    if (!refresh && page === 0 && category !== 'all' && category !== 'music') {
        const cached = db
            .prepare(`SELECT video_ids_json, updated_at FROM feed_queries WHERE query_key = ?`)
            .get(key);
        if (cached && Date.now() - cached.updated_at < FEED_TTL_MS) {
            const ids = JSON.parse(cached.video_ids_json);
            if (ids.length > 0) {
                const placeholders = ids.map(() => '?').join(',');
                const rows = db.prepare(`SELECT * FROM video_cache WHERE id IN (${placeholders})`).all(...ids);
                const byId = new Map(rows.map((r) => [r.id, rowToVideoItem(r)]));
                const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
                if (ordered.length >= 16) {
                    return { items: ordered, category, source: 'innertube' };
                }
            }
        }
    }
    // Personalized Home Feed (learns from affinity OR synced YouTube cookies)
    if (category === 'all') {
        try {
            const home = await innertubePersonalizedHome(page);
            if (home.items.length > 0) {
                upsertVideosToCache(home.items);
                return {
                    items: home.items,
                    category,
                    source: home.source,
                    affinityTopics: home.affinityTopics,
                };
            }
        }
        catch {
            // fall through to yt-dlp
        }
    }
    // Live Broadcasts Feed
    if (category === 'live' && page === 0) {
        try {
            const liveItems = await innertubeLiveFeed();
            if (liveItems.length > 0) {
                upsertVideosToCache(liveItems);
                return { items: liveItems, category, source: 'innertube' };
            }
        }
        catch {
            // fall through
        }
    }
    // Real YouTube Music Feed (WEB_REMIX FEmusic_home + Radio shelves)
    if (category === 'music' && page === 0) {
        try {
            const music = await innertubeMusicHome();
            if (music.items.length > 0) {
                upsertVideosToCache(music.items);
                return {
                    items: music.items,
                    shelves: music.shelves,
                    category,
                    source: 'innertube',
                };
            }
        }
        catch {
            // fall through
        }
    }
    // Topic Feeds via parallel Innertube search (fast ~500ms, 30-45 videos!)
    const queries = CATEGORY_QUERIES[category] || CATEGORY_QUERIES.all;
    try {
        const targetQueries = page > 0 ? [queries[page % queries.length] + ' latest'] : queries.slice(0, 2);
        const results = await Promise.allSettled(targetQueries.map((q) => innertubeSearch(q, undefined, category)));
        const seen = new Set();
        const items = [];
        for (const r of results) {
            if (r.status === 'fulfilled') {
                for (const v of r.value.items) {
                    if (!seen.has(v.id)) {
                        seen.add(v.id);
                        items.push(v);
                    }
                }
            }
        }
        if (items.length > 0) {
            upsertVideosToCache(items);
            if (page === 0) {
                db.prepare(`
          INSERT INTO feed_queries (query_key, video_ids_json, updated_at)
          VALUES (?, ?, ?)
          ON CONFLICT(query_key) DO UPDATE SET video_ids_json = excluded.video_ids_json, updated_at = excluded.updated_at
        `).run(key, JSON.stringify(items.map((v) => v.id)), Date.now());
            }
            return { items, category, source: 'innertube' };
        }
    }
    catch {
        // fallback to yt-dlp below
    }
    // Fallback: yt-dlp
    const fallback = await searchVideosRawYtDlp(queries[0], 24, category);
    return { items: fallback, category, source: 'ytdlp' };
}
export async function searchVideosMultiEngine(query, continuation) {
    try {
        const res = await innertubeSearch(query, continuation, 'search');
        if (res.items.length > 0) {
            upsertVideosToCache(res.items);
            return { items: res.items, continuation: res.continuation, source: 'innertube' };
        }
    }
    catch {
        // fall through
    }
    const items = await searchVideosRawYtDlp(query, 28, 'search');
    return { items, continuation: null, source: 'ytdlp' };
}
export async function searchVideosRawYtDlp(query, limit = 24, category = 'search') {
    const data = await runYtDlpJson([
        '--flat-playlist',
        '--dump-single-json',
        '--no-warnings',
        '--ignore-errors',
        `ytsearch${limit}:${query}`,
    ]);
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    const items = [];
    for (const e of entries) {
        const normalized = normalizeEntry(e, category);
        if (normalized)
            items.push(normalized);
    }
    upsertVideosToCache(items);
    return items;
}
export async function getShortsFeed(refresh = false) {
    const key = 'feed:shorts_curated';
    if (!refresh) {
        const cached = db
            .prepare(`SELECT video_ids_json, updated_at FROM feed_queries WHERE query_key = ?`)
            .get(key);
        if (cached && Date.now() - cached.updated_at < FEED_TTL_MS) {
            const ids = JSON.parse(cached.video_ids_json);
            if (ids.length > 0) {
                const placeholders = ids.map(() => '?').join(',');
                const rows = db.prepare(`SELECT * FROM video_cache WHERE id IN (${placeholders})`).all(...ids);
                const byId = new Map(rows.map((r) => [r.id, rowToVideoItem(r)]));
                const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
                if (ordered.length > 0)
                    return ordered;
            }
        }
    }
    // Fast primary Shorts feed via Innertube (<800ms, 40+ Shorts!)
    const fastShorts = await innertubeShortsFeed().catch(() => []);
    if (fastShorts.length > 0) {
        upsertVideosToCache(fastShorts);
        db.prepare(`
      INSERT INTO feed_queries (query_key, video_ids_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(query_key) DO UPDATE SET video_ids_json = excluded.video_ids_json, updated_at = excluded.updated_at
    `).run(key, JSON.stringify(fastShorts.map((v) => v.id)), Date.now());
        return fastShorts;
    }
    const results = await Promise.allSettled([
        runYtDlpJson([
            '--flat-playlist',
            '--dump-single-json',
            '--no-warnings',
            '--playlist-end',
            '14',
            'https://www.youtube.com/@mkbhd/shorts',
        ]),
        runYtDlpJson([
            '--flat-playlist',
            '--dump-single-json',
            '--no-warnings',
            '--playlist-end',
            '14',
            'https://www.youtube.com/@Fireship/shorts',
        ]),
        runYtDlpJson([
            '--flat-playlist',
            '--dump-single-json',
            '--no-warnings',
            '--playlist-end',
            '12',
            'https://www.youtube.com/@kurzgesagt/shorts',
        ]),
    ]);
    const shorts = [];
    const seen = new Set();
    for (const r of results) {
        if (r.status === 'fulfilled' && Array.isArray(r.value?.entries)) {
            const chName = r.value.channel || r.value.uploader || 'Creator';
            const chId = r.value.channel_id || r.value.uploader_id || 'unknown';
            for (const e of r.value.entries) {
                const norm = normalizeEntry({ ...e, channel: e.channel || chName, channel_id: e.channel_id || chId }, 'shorts');
                if (norm && !seen.has(norm.id)) {
                    seen.add(norm.id);
                    shorts.push({ ...norm, isShort: true });
                }
            }
        }
    }
    if (shorts.length === 0) {
        const fallback = await searchVideosRawYtDlp('amazing tech gadget #shorts', 18, 'shorts');
        shorts.push(...fallback.map((v) => ({ ...v, isShort: true })));
    }
    if (shorts.length > 0) {
        upsertVideosToCache(shorts);
        db.prepare(`
      INSERT INTO feed_queries (query_key, video_ids_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(query_key) DO UPDATE SET video_ids_json = excluded.video_ids_json, updated_at = excluded.updated_at
    `).run(key, JSON.stringify(shorts.map((v) => v.id)), Date.now());
    }
    return shorts;
}
export async function getSponsorBlockSegments(videoId) {
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1600);
        const url = `https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(videoId)}&categories=${encodeURIComponent(JSON.stringify(['sponsor', 'selfpromo', 'interaction', 'intro', 'outro']))}`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok)
            return [];
        const data = await res.json();
        return Array.isArray(data)
            ? data.map((s) => ({
                category: String(s.category || 'sponsor'),
                segment: [Number(s.segment?.[0] || 0), Number(s.segment?.[1] || 0)],
                UUID: String(s.UUID || Math.random()),
            }))
            : [];
    }
    catch {
        return [];
    }
}
export async function getYoutubeSuggestions(query) {
    if (!query.trim())
        return [];
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1800);
        const res = await fetch(`https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(query)}`, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok)
            return [];
        const data = (await res.json());
        return Array.isArray(data?.[1]) ? data[1].slice(0, 8).map(String) : [];
    }
    catch {
        return [];
    }
}
// Background prefetch deduplication
const prefetchingIds = new Set();
export async function getVideoDetails(videoId, skipPrefetch = false) {
    const now = Date.now();
    const cached = db.prepare(`SELECT * FROM video_cache WHERE id = ?`).get(videoId);
    let detailData = null;
    if (cached && cached.details_expires_at > now && cached.formats_json && cached.formats_json !== '{}') {
        const parsedFormats = JSON.parse(cached.formats_json);
        const cachedRelated = JSON.parse(cached.related_json || '[]');
        if ((parsedFormats.muxedFormats?.length || 0) + (parsedFormats.videoFormats?.length || 0) > 0 || parsedFormats.liveManifestUrl) {
            detailData = {
                video: rowToVideoItem(cached),
                description: cached.description || '',
                likeCount: Number(cached.like_count || 0),
                subscriberCount: Number(cached.subscriber_count || 0),
                tags: JSON.parse(cached.tags_json || '[]'),
                chapters: JSON.parse(cached.chapters_json || '[]'),
                subtitles: JSON.parse(cached.subtitles_json || '[]'),
                muxedFormats: parsedFormats.muxedFormats || [],
                videoFormats: parsedFormats.videoFormats || [],
                audioFormats: parsedFormats.audioFormats || [],
                liveManifestUrl: String(parsedFormats.liveManifestUrl || ''),
                related: cachedRelated,
            };
        }
    }
    if (!detailData) {
        // Fast Primary Engine: Innertube /player (IOS client ~450ms) + /next in parallel!
        const isLikelyMusic = Boolean(cached?.category === 'music');
        const [playerRes, nextRes] = await Promise.all([
            innertubePlayer(videoId).catch(() => null),
            innertubeNext(videoId, isLikelyMusic).catch(() => ({ related: [], commentsToken: null })),
        ]);
        if (playerRes) {
            let liveManifestUrl = playerRes.liveManifestUrl || '';
            if (playerRes.video.isLive && !liveManifestUrl) {
                const selection = await getYtDlpLiveHls(videoId).catch(() => null);
                if (selection)
                    liveManifestUrl = getYtDlpLiveHlsMasterUrl(videoId, selection);
            }
            let related = nextRes.related;
            if (playerRes.video.category === 'music' && related.length < 12) {
                const mixRes = await innertubeNext(videoId, true).catch(() => ({ related: [] }));
                if (mixRes.related.length > related.length)
                    related = mixRes.related;
            }
            if (related.length === 0) {
                const fallbackRelated = await innertubeSearch(playerRes.video.title.split(/\s+/).slice(0, 4).join(' '), undefined, 'related').catch(() => ({ items: [] }));
                related = fallbackRelated.items.filter((v) => v.id !== videoId);
            }
            upsertVideosToCache([playerRes.video, ...related]);
            detailData = {
                video: playerRes.video,
                description: playerRes.description,
                likeCount: 0,
                subscriberCount: 0,
                tags: playerRes.tags,
                chapters: playerRes.chapters,
                subtitles: playerRes.subtitles,
                muxedFormats: playerRes.muxedFormats,
                videoFormats: playerRes.videoFormats,
                audioFormats: playerRes.audioFormats,
                liveManifestUrl,
                related,
            };
        }
        else {
            // Fallback Engine: yt-dlp
            const raw = await runYtDlpJson([
                '--dump-single-json',
                '--no-warnings',
                '--no-playlist',
                `https://www.youtube.com/watch?v=${videoId}`,
            ], 60000);
            if (!raw || typeof raw !== 'object') {
                throw new Error('Could not extract metadata for this video');
            }
            const formats = Array.isArray(raw.formats) ? raw.formats : [];
            const liveSelection = raw.is_live ? selectYtDlpLiveHls(formats) : null;
            const liveManifestUrl = String(raw.hls_manifest_url ||
                raw.hlsManifestUrl ||
                (liveSelection ? getYtDlpLiveHlsMasterUrl(videoId, liveSelection) : '') ||
                '');
            const muxedFormats = [];
            const videoFormats = [];
            const audioFormats = [];
            for (const f of formats) {
                if (!f.url || f.protocol === 'mhtml' || String(f.ext) === 'mhtml')
                    continue;
                if (String(f.protocol || '').includes('mhtml') || String(f.protocol || '').includes('m3u8'))
                    continue;
                if (f.vcodec === 'none' && f.acodec === 'none')
                    continue;
                if (String(f.format_note || '').toLowerCase().includes('storyboard'))
                    continue;
                const hasVideo = f.vcodec && f.vcodec !== 'none';
                const hasAudio = f.acodec && f.acodec !== 'none';
                const height = Number(f.height || 0);
                const fps = Number(f.fps || 30);
                const item = {
                    itag: String(f.format_id || ''),
                    label: height ? `${height}p${fps > 30 ? Math.round(fps) : ''}` : f.format_note || 'Audio',
                    height,
                    fps,
                    ext: String(f.ext || 'mp4'),
                    vcodec: String(f.vcodec || 'none'),
                    acodec: String(f.acodec || 'none'),
                    url: String(f.url),
                    filesize: Number(f.filesize || f.filesize_approx || 0),
                    isMuxed: Boolean(hasVideo && hasAudio),
                    isAudioOnly: Boolean(!hasVideo && hasAudio),
                };
                if (hasVideo && hasAudio && ['mp4', 'webm'].includes(item.ext)) {
                    muxedFormats.push(item);
                }
                else if (hasVideo && !hasAudio && ['mp4', 'webm'].includes(item.ext)) {
                    videoFormats.push(item);
                }
                else if (!hasVideo && hasAudio && ['m4a', 'mp4', 'webm'].includes(item.ext)) {
                    audioFormats.push(item);
                }
            }
            const dedupVideo = new Map();
            const codecScore = (vc) => vc.startsWith('avc1') ? 4 : vc.startsWith('vp9') || vc.startsWith('vp09') ? 2 : 1;
            for (const vf of videoFormats) {
                if (!vf.height || vf.height < 144)
                    continue;
                const key = `${vf.height}-${vf.fps > 30 ? '60' : '30'}`;
                const existing = dedupVideo.get(key);
                if (!existing || codecScore(vf.vcodec) > codecScore(existing.vcodec)) {
                    dedupVideo.set(key, vf);
                }
            }
            const sortedVideo = [...dedupVideo.values()].sort((a, b) => b.height - a.height || b.fps - a.fps);
            const sortedMuxed = muxedFormats.sort((a, b) => b.height - a.height);
            const sortedAudio = audioFormats.sort((a, b) => {
                const aScore = a.ext === 'm4a' ? 2 : 1;
                const bScore = b.ext === 'm4a' ? 2 : 1;
                return bScore - aScore || (b.filesize || 0) - (a.filesize || 0);
            });
            const subtitles = [];
            const preferredLangs = ['en', 'th', 'ja', 'ko', 'zh-Hans', 'es', 'fr', 'de'];
            const addSubs = (subObj, isAuto) => {
                if (!subObj)
                    return;
                for (const [lang, tracks] of Object.entries(subObj)) {
                    if (!preferredLangs.some((p) => lang === p || lang.startsWith(`${p}-`)))
                        continue;
                    if (subtitles.some((s) => s.lang === lang))
                        continue;
                    const vtt = Array.isArray(tracks) ? tracks.find((t) => t.ext === 'vtt') : null;
                    if (vtt?.url) {
                        subtitles.push({
                            lang,
                            label: `${vtt.name || lang.toUpperCase()}${isAuto ? ' (Auto)' : ''}`,
                            url: vtt.url,
                            isAuto,
                        });
                    }
                }
            };
            addSubs(raw.subtitles, false);
            addSubs(raw.automatic_captions, true);
            const chapters = Array.isArray(raw.chapters)
                ? raw.chapters.map((c) => ({
                    title: String(c.title || ''),
                    start_time: Number(c.start_time || 0),
                    end_time: Number(c.end_time || 0),
                }))
                : [];
            const rawCategories = Array.isArray(raw.categories) ? raw.categories.map(String) : [];
            const videoCategory = rawCategories.some((c) => c.toLowerCase().includes('music')) ? 'music' : rawCategories[0] || 'all';
            const video = {
                id: String(raw.id || videoId),
                title: String(raw.title || 'Untitled'),
                channelId: String(raw.channel_id || raw.uploader_id || 'unknown'),
                channelName: String(raw.channel || raw.uploader || 'Unknown creator'),
                channelHandle: String(raw.uploader_id || ''),
                channelAvatar: '',
                thumbnail: pickBestThumbnail(raw, videoId),
                duration: Number(raw.duration || 0),
                durationText: raw.duration_string || formatDuration(Number(raw.duration || 0)),
                viewCount: Number(raw.view_count || 0),
                uploadDate: String(raw.upload_date || ''),
                category: videoCategory,
                isShort: Number(raw.duration || 0) > 0 && Number(raw.duration || 0) <= 62 && String(raw.webpage_url || '').includes('/shorts/'),
                isLive: Boolean(raw.is_live),
            };
            let related = nextRes.related;
            if (related.length === 0) {
                const fallbackRelated = await innertubeSearch(video.title.split(/\s+/).slice(0, 4).join(' '), undefined, 'related').catch(() => ({ items: [] }));
                related = fallbackRelated.items.filter((v) => v.id !== videoId);
            }
            upsertVideosToCache([video, ...related]);
            detailData = {
                video,
                description: String(raw.description || ''),
                likeCount: Number(raw.like_count || 0),
                subscriberCount: Number(raw.channel_follower_count || 0),
                tags: Array.isArray(raw.tags) ? raw.tags.slice(0, 12).map(String) : [],
                chapters,
                subtitles: subtitles.slice(0, 8),
                muxedFormats: sortedMuxed,
                videoFormats: sortedVideo,
                audioFormats: sortedAudio.slice(0, 3),
                liveManifestUrl,
                related,
            };
        }
        db.prepare(`
      UPDATE video_cache
      SET description = ?, like_count = ?, subscriber_count = ?, tags_json = ?,
          chapters_json = ?, subtitles_json = ?, formats_json = ?, related_json = ?,
          details_expires_at = ?, updated_at = ?
      WHERE id = ?
    `).run(detailData.description, detailData.likeCount, detailData.subscriberCount, JSON.stringify(detailData.tags), JSON.stringify(detailData.chapters), JSON.stringify(detailData.subtitles), JSON.stringify({
            muxedFormats: detailData.muxedFormats,
            videoFormats: detailData.videoFormats,
            audioFormats: detailData.audioFormats,
            liveManifestUrl: detailData.liveManifestUrl,
        }), JSON.stringify(detailData.related), now + 1000 * 60 * 120, now, videoId);
    }
    // Background pre-warm the #1 Up Next video so switching to the next song/video is instant!
    if (!skipPrefetch && detailData.related[0]?.id) {
        const nextId = detailData.related[0].id;
        if (!prefetchingIds.has(nextId)) {
            prefetchingIds.add(nextId);
            setTimeout(() => {
                getVideoDetails(nextId, true)
                    .catch(() => { })
                    .finally(() => prefetchingIds.delete(nextId));
            }, 400);
        }
    }
    const sponsorSegments = await getSponsorBlockSegments(videoId);
    const accountKey = getActiveAccountKey();
    const likeRow = db.prepare(`SELECT status FROM likes WHERE account_key = ? AND video_id = ?`).get(accountKey, videoId);
    const subRow = db
        .prepare(`SELECT notify FROM subscriptions WHERE account_key = ? AND channel_id = ?`)
        .get(accountKey, detailData.video.channelId);
    const playlistRows = db
        .prepare(`SELECT pi.playlist_id FROM playlist_items pi JOIN playlists p ON p.id = pi.playlist_id WHERE p.account_key = ? AND pi.video_id = ?`)
        .all(accountKey, videoId);
    const historyRow = db
        .prepare(`SELECT progress_seconds FROM watch_history WHERE account_key = ? AND video_id = ?`)
        .get(accountKey, videoId);
    return {
        ...detailData.video,
        description: detailData.description,
        likeCount: detailData.likeCount,
        subscriberCount: detailData.subscriberCount,
        tags: detailData.tags,
        chapters: detailData.chapters,
        subtitles: detailData.subtitles,
        muxedFormats: detailData.muxedFormats,
        videoFormats: detailData.videoFormats,
        audioFormats: detailData.audioFormats,
        liveManifestUrl: detailData.liveManifestUrl,
        sponsorSegments,
        related: detailData.related,
        userState: {
            likeStatus: likeRow?.status || null,
            subscribed: Boolean(subRow),
            notify: Boolean(subRow?.notify),
            inWatchLater: playlistRows.some((p) => p.playlist_id === (accountKey === 'guest' ? 'watch-later' : `watch-later:${accountKey}`)),
            playlistIds: playlistRows.map((p) => p.playlist_id),
            resumeAt: historyRow?.progress_seconds || 0,
        },
    };
}
export async function getVideoComments(videoId, cursor, sort = 'top') {
    let localComments = [];
    if (!cursor) {
        const localRows = db
            .prepare(`SELECT * FROM local_comments WHERE video_id = ? ORDER BY created_at DESC`)
            .all(videoId);
        localComments = localRows.map((r) => ({
            id: r.id,
            author: r.author,
            text: r.text,
            likes: r.likes,
            timeText: 'Just now',
            isLocal: true,
        }));
    }
    // Fast Innertube comments (~400ms, supports pagination!)
    try {
        const res = await innertubeComments(videoId, cursor, sort);
        if (res.comments.length > 0 || cursor) {
            return {
                comments: [...localComments, ...res.comments],
                nextCursor: res.nextCursor,
            };
        }
    }
    catch {
        // fallback to yt-dlp
    }
    try {
        const raw = await runYtDlpJson([
            '--dump-single-json',
            '--skip-download',
            '--no-warnings',
            '--write-comments',
            '--extractor-args',
            'youtube:max_comments=40,all,40;comment_sort=top',
            `https://www.youtube.com/watch?v=${videoId}`,
        ], 35000);
        const ytComments = Array.isArray(raw.comments)
            ? raw.comments.slice(0, 40).map((c) => ({
                id: String(c.id || Math.random()),
                author: String(c.author || '@viewer'),
                authorThumbnail: String(c.author_thumbnail || ''),
                text: String(c.text || ''),
                likes: Number(c.like_count || 0),
                timeText: String(c._time_text || ''),
                isPinned: Boolean(c.is_pinned),
                isHearted: Boolean(c.is_favorited),
                isOwner: Boolean(c.author_is_uploader),
                replyCount: 0,
            }))
            : [];
        return { comments: [...localComments, ...ytComments], nextCursor: null };
    }
    catch {
        return { comments: localComments, nextCursor: null };
    }
}
export async function getChannelProfile(channelRef) {
    // Fast Innertube Channel Browser (loads 60-90+ videos & shorts in ~1s!)
    const fast = await innertubeChannelFast(channelRef).catch(() => null);
    if (fast && (fast.videos.length > 0 || fast.shorts.length > 0)) {
        upsertVideosToCache([...fast.videos, ...fast.shorts]);
        return fast;
    }
    const isHandle = channelRef.startsWith('@');
    const baseUrl = channelRef.startsWith('http')
        ? channelRef
        : isHandle
            ? `https://www.youtube.com/${channelRef}`
            : `https://www.youtube.com/channel/${channelRef}`;
    const [videosRes, shortsRes] = await Promise.allSettled([
        runYtDlpJson([
            '--flat-playlist',
            '--dump-single-json',
            '--no-warnings',
            '--playlist-end',
            '100',
            `${baseUrl}/videos`,
        ]),
        runYtDlpJson([
            '--flat-playlist',
            '--dump-single-json',
            '--no-warnings',
            '--playlist-end',
            '50',
            `${baseUrl}/shorts`,
        ]),
    ]);
    const vData = videosRes.status === 'fulfilled' ? videosRes.value : {};
    const sData = shortsRes.status === 'fulfilled' ? shortsRes.value : {};
    const chId = String(vData.channel_id || sData.channel_id || channelRef);
    const chName = String(vData.channel || vData.uploader || sData.channel || channelRef);
    const chHandle = String(vData.uploader_id || sData.uploader_id || (isHandle ? channelRef : ''));
    const thumbs = Array.isArray(vData.thumbnails) ? vData.thumbnails : [];
    const avatar = thumbs.find((t) => String(t.id || '').includes('avatar') || (t.width && t.width === t.height))?.url || '';
    const banner = thumbs.find((t) => String(t.id || '').includes('banner') || (t.width && t.width > 900 && t.height < 400))?.url || '';
    const videos = (Array.isArray(vData.entries) ? vData.entries : [])
        .map((e) => normalizeEntry({ ...e, channel: chName, channel_id: chId, uploader_id: chHandle }, 'channel'))
        .filter(Boolean);
    const shorts = (Array.isArray(sData.entries) ? sData.entries : [])
        .map((e) => {
        const n = normalizeEntry({ ...e, channel: chName, channel_id: chId, uploader_id: chHandle }, 'shorts');
        return n ? { ...n, isShort: true } : null;
    })
        .filter(Boolean);
    upsertVideosToCache([...videos, ...shorts]);
    return {
        id: chId,
        name: chName,
        handle: chHandle,
        description: String(vData.description || ''),
        avatar,
        banner,
        subscriberCount: Number(vData.channel_follower_count || 0),
        videos,
        shorts,
    };
}
export function startDownloadJob(videoId, title, channelName, thumbnail, mode, quality = '1080') {
    const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const safeBase = title.replace(/[<>:"/\\|?*]+/g, '_').slice(0, 70) || videoId;
    const formatLabel = mode === 'audio' ? 'Audio MP3 (320kbps)' : `MP4 (${quality}p)`;
    const outTemplate = path.join(DOWNLOADS_DIR, `${safeBase} [${videoId}].%(ext)s`);
    db.prepare(`
    INSERT INTO downloads (id, video_id, title, channel_name, thumbnail, format_label, file_name, file_size, status, progress, error, created_at)
    VALUES (?, ?, ?, ?, ?, ?, '', 0, 'downloading', 0, '', ?)
  `).run(id, videoId, title, channelName, thumbnail, formatLabel, new Date().toISOString());
    const args = mode === 'audio'
        ? [
            ...getCookieArgs(),
            '--newline',
            '--no-playlist',
            '-x',
            '--audio-format',
            'mp3',
            '--audio-quality',
            '0',
            '-o',
            outTemplate,
            `https://www.youtube.com/watch?v=${videoId}`,
        ]
        : [
            ...getCookieArgs(),
            '--newline',
            '--no-playlist',
            '-f',
            `bestvideo[height<=${quality}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${quality}]+bestaudio/best[height<=${quality}]/best`,
            '--merge-output-format',
            'mp4',
            '-o',
            outTemplate,
            `https://www.youtube.com/watch?v=${videoId}`,
        ];
    const proc = spawn(YTDLP_BIN, args, { windowsHide: true });
    proc.stdout.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        const match = text.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
        if (match) {
            const pct = Math.min(99, parseFloat(match[1]));
            db.prepare(`UPDATE downloads SET progress = ?, status = 'downloading' WHERE id = ?`).run(pct, id);
        }
        if (text.includes('[Merger]') || text.includes('[ExtractAudio]')) {
            db.prepare(`UPDATE downloads SET status = 'processing', progress = 99 WHERE id = ?`).run(id);
        }
    });
    let stderrBuf = '';
    proc.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf8');
    });
    proc.on('close', (code) => {
        if (code === 0) {
            const expectedExt = mode === 'audio' ? 'mp3' : 'mp4';
            const files = fs.readdirSync(DOWNLOADS_DIR).filter((f) => f.includes(`[${videoId}]`) && f.endsWith(`.${expectedExt}`));
            const fileName = files[0] || '';
            const fileSize = fileName ? fs.statSync(path.join(DOWNLOADS_DIR, fileName)).size : 0;
            db.prepare(`UPDATE downloads SET status = 'completed', progress = 100, file_name = ?, file_size = ? WHERE id = ?`).run(fileName, fileSize, id);
        }
        else {
            db.prepare(`UPDATE downloads SET status = 'error', error = ? WHERE id = ?`).run(stderrBuf.slice(0, 300) || `Exited with code ${code}`, id);
        }
    });
    return id;
}
export function rowToVideoItem(r) {
    return {
        id: r.id,
        title: r.title,
        channelId: r.channel_id,
        channelName: r.channel_name,
        channelHandle: r.channel_handle || '',
        channelAvatar: r.channel_avatar || '',
        thumbnail: r.thumbnail,
        duration: Number(r.duration || 0),
        durationText: r.duration_text || formatDuration(Number(r.duration || 0)),
        viewCount: Number(r.view_count || 0),
        uploadDate: r.upload_date || '',
        category: r.category || 'all',
        isShort: Boolean(r.is_short),
        isLive: Boolean(r.is_live),
        progressSeconds: r.progress_seconds !== undefined ? Number(r.progress_seconds) : undefined,
    };
}
