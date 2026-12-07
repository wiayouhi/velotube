import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { db, DOWNLOADS_DIR } from './db.js';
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
function runYtDlpJson(args, timeoutMs = 45000) {
    return new Promise((resolve, reject) => {
        const proc = spawn(YTDLP_BIN, args, {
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
                // Sometimes yt-dlp prints multiple JSON lines; parse last valid JSON object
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
        // Prefer medium-high jpg thumbnail (mqdefault / hqdefault / maxres)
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
    // Skip channels/playlists accidentally returned in flat search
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
    trending: ['trending viral video 2026', 'most popular tech video'],
    tech: ['programming software engineering documentary', 'new hardware review 2026'],
    music: ['live studio session concert 4k', 'synthwave electronic mix'],
    design: ['ui ux design craft architecture', 'motion graphics breakdown'],
    gaming: ['indie game showcase trailer 4k', 'speedrun documentary'],
    science: ['space astronomy documentary 4k', 'physics animation explained'],
    podcasts: ['deep tech founder podcast interview', 'long form conversation'],
    thai: ['เพลงใหม่ล่าสุด 2026', 'รีวิวไอที ไทย'],
    shorts: ['youtube shorts science tech satisfying'],
};
const FEED_TTL_MS = 1000 * 60 * 30; // 30 minutes
export async function getFeedVideos(category = 'all', refresh = false) {
    const key = `feed:${category}`;
    if (!refresh) {
        const cached = db
            .prepare(`SELECT video_ids_json, updated_at FROM feed_queries WHERE query_key = ?`)
            .get(key);
        if (cached && Date.now() - cached.updated_at < FEED_TTL_MS) {
            const ids = JSON.parse(cached.video_ids_json);
            if (ids.length > 0) {
                const placeholders = ids.map(() => '?').join(',');
                const rows = db
                    .prepare(`SELECT * FROM video_cache WHERE id IN (${placeholders})`)
                    .all(...ids);
                const byId = new Map(rows.map((r) => [r.id, rowToVideoItem(r)]));
                const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
                if (ordered.length > 0)
                    return ordered;
            }
        }
    }
    const queries = CATEGORY_QUERIES[category] || CATEGORY_QUERIES.all;
    const perQuery = category === 'all' ? 6 : 14;
    const searchTarget = category === 'shorts' ? 'youtube shorts' : queries[0];
    let allVideos = [];
    if (category === 'all') {
        // Run two representative queries in parallel for a varied home feed
        const results = await Promise.allSettled(queries.slice(0, 3).map((q) => searchVideosRaw(q, perQuery, category)));
        const seen = new Set();
        for (const res of results) {
            if (res.status === 'fulfilled') {
                for (const v of res.value) {
                    if (!seen.has(v.id)) {
                        seen.add(v.id);
                        allVideos.push(v);
                    }
                }
            }
        }
    }
    else {
        allVideos = await searchVideosRaw(searchTarget, perQuery, category);
        if (category === 'shorts') {
            allVideos = allVideos.map((v) => ({ ...v, isShort: true }));
        }
    }
    if (allVideos.length > 0) {
        upsertVideosToCache(allVideos);
        db.prepare(`
      INSERT INTO feed_queries (query_key, video_ids_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(query_key) DO UPDATE SET video_ids_json = excluded.video_ids_json, updated_at = excluded.updated_at
    `).run(key, JSON.stringify(allVideos.map((v) => v.id)), Date.now());
    }
    return allVideos;
}
export async function searchVideosRaw(query, limit = 20, category = 'search') {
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
    // Pull real shorts from popular channels + shorts search
    const results = await Promise.allSettled([
        runYtDlpJson([
            '--flat-playlist',
            '--dump-single-json',
            '--no-warnings',
            '--playlist-end',
            '10',
            'https://www.youtube.com/@mkbhd/shorts',
        ]),
        runYtDlpJson([
            '--flat-playlist',
            '--dump-single-json',
            '--no-warnings',
            '--playlist-end',
            '10',
            'https://www.youtube.com/@Fireship/shorts',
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
        const fallback = await searchVideosRaw('amazing tech gadget #shorts', 12, 'shorts');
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
        const timer = setTimeout(() => controller.abort(), 2200);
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
        const timer = setTimeout(() => controller.abort(), 2000);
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
export async function getVideoDetails(videoId) {
    const now = Date.now();
    const cached = db.prepare(`SELECT * FROM video_cache WHERE id = ?`).get(videoId);
    let detailData = null;
    // YouTube stream URLs expire after ~6 hours; cache details for 2 hours
    if (cached && cached.details_expires_at > now && cached.formats_json && cached.formats_json !== '{}') {
        const parsedFormats = JSON.parse(cached.formats_json);
        if ((parsedFormats.muxedFormats?.length || 0) + (parsedFormats.videoFormats?.length || 0) > 0) {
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
                related: JSON.parse(cached.related_json || '[]'),
            };
        }
    }
    if (!detailData) {
        const raw = await runYtDlpJson([
            '--dump-single-json',
            '--no-warnings',
            '--no-playlist',
            '--extractor-args',
            'youtube:player_client=web,android',
            `https://www.youtube.com/watch?v=${videoId}`,
        ], 60000);
        const formats = Array.isArray(raw.formats) ? raw.formats : [];
        const muxedFormats = [];
        const videoFormats = [];
        const audioFormats = [];
        for (const f of formats) {
            if (!f.url || f.protocol === 'mhtml' || String(f.ext) === 'mhtml')
                continue;
            // Skip storyboard/images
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
                // Prefer browser-compatible codecs (avc1 / vp9 / av01)
                videoFormats.push(item);
            }
            else if (!hasVideo && hasAudio && ['m4a', 'mp4', 'webm'].includes(item.ext)) {
                audioFormats.push(item);
            }
        }
        // Deduplicate & sort video formats descending by height, preferring avc1/mp4 then vp9
        const dedupVideo = new Map();
        const codecScore = (vc) => vc.startsWith('avc1') ? 3 : vc.startsWith('vp9') || vc.startsWith('vp09') ? 2 : 1;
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
        // Subtitles: collect clean VTT tracks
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
            category: Array.isArray(raw.categories) && raw.categories[0] ? String(raw.categories[0]) : 'all',
            isShort: Number(raw.duration || 0) > 0 && Number(raw.duration || 0) <= 62 && String(raw.webpage_url || '').includes('/shorts/'),
            isLive: Boolean(raw.is_live),
        };
        // Related videos: query by top tags/title from cache or fast search
        let related = [];
        const cachedRelatedRows = db
            .prepare(`SELECT * FROM video_cache WHERE id != ? ORDER BY updated_at DESC LIMIT 14`)
            .all(videoId);
        if (cachedRelatedRows.length >= 6) {
            related = cachedRelatedRows.map(rowToVideoItem);
        }
        else {
            try {
                related = (await searchVideosRaw(video.title.split(/\s+/).slice(0, 4).join(' '), 10, 'related')).filter((v) => v.id !== videoId);
            }
            catch {
                related = [];
            }
        }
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
            related,
        };
        upsertVideosToCache([video]);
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
        }), JSON.stringify(detailData.related), now + 1000 * 60 * 120, now, videoId);
    }
    // Merge live user state + SponsorBlock
    const sponsorSegments = await getSponsorBlockSegments(videoId);
    const likeRow = db.prepare(`SELECT status FROM likes WHERE video_id = ?`).get(videoId);
    const subRow = db
        .prepare(`SELECT notify FROM subscriptions WHERE channel_id = ?`)
        .get(detailData.video.channelId);
    const playlistRows = db
        .prepare(`SELECT playlist_id FROM playlist_items WHERE video_id = ?`)
        .all(videoId);
    const historyRow = db
        .prepare(`SELECT progress_seconds FROM watch_history WHERE video_id = ?`)
        .get(videoId);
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
        sponsorSegments,
        related: detailData.related,
        userState: {
            likeStatus: likeRow?.status || null,
            subscribed: Boolean(subRow),
            notify: Boolean(subRow?.notify),
            inWatchLater: playlistRows.some((p) => p.playlist_id === 'watch-later'),
            playlistIds: playlistRows.map((p) => p.playlist_id),
            resumeAt: historyRow?.progress_seconds || 0,
        },
    };
}
export async function getVideoComments(videoId) {
    const localRows = db
        .prepare(`SELECT * FROM local_comments WHERE video_id = ? ORDER BY created_at DESC`)
        .all(videoId);
    const localComments = localRows.map((r) => ({
        id: r.id,
        author: r.author,
        text: r.text,
        likes: r.likes,
        timeText: 'Just now',
        isLocal: true,
    }));
    try {
        const raw = await runYtDlpJson([
            '--dump-single-json',
            '--skip-download',
            '--no-warnings',
            '--write-comments',
            '--extractor-args',
            'youtube:max_comments=25,all,25;comment_sort=top',
            `https://www.youtube.com/watch?v=${videoId}`,
        ], 35000);
        const ytComments = Array.isArray(raw.comments)
            ? raw.comments.slice(0, 30).map((c) => ({
                id: String(c.id || Math.random()),
                author: String(c.author || '@viewer'),
                authorThumbnail: String(c.author_thumbnail || ''),
                text: String(c.text || ''),
                likes: Number(c.like_count || 0),
                timeText: String(c._time_text || ''),
                isPinned: Boolean(c.is_pinned),
                isHearted: Boolean(c.is_favorited),
                isOwner: Boolean(c.author_is_uploader),
                replyCount: Number(c.parent === 'root' ? 0 : 0),
            }))
            : [];
        return [...localComments, ...ytComments];
    }
    catch {
        return localComments;
    }
}
export async function getChannelProfile(channelRef) {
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
            '20',
            `${baseUrl}/videos`,
        ]),
        runYtDlpJson([
            '--flat-playlist',
            '--dump-single-json',
            '--no-warnings',
            '--playlist-end',
            '12',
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
