import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { db, DOWNLOADS_DIR, getSettingsObject } from './db.js';
import { YTDLP_BIN, getFeedVideos, getShortsFeed, searchVideosRaw, getVideoDetails, getVideoComments, getChannelProfile, getYoutubeSuggestions, startDownloadJob, rowToVideoItem, upsertVideosToCache, } from './ytdlp.js';
const app = express();
const PORT = Number(process.env.PORT || 4321);
app.use(cors());
app.use(express.json({ limit: '2mb' }));
// Health check
app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ytdlp: YTDLP_BIN, timestamp: Date.now() });
});
// Home / Category Feed
app.get('/api/feed', async (req, res) => {
    try {
        const category = String(req.query.category || 'all').toLowerCase();
        const refresh = req.query.refresh === 'true';
        const items = category === 'shorts' ? await getShortsFeed(refresh) : await getFeedVideos(category, refresh);
        res.json({ items, category });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Shorts Feed
app.get('/api/shorts', async (req, res) => {
    try {
        const refresh = req.query.refresh === 'true';
        const items = await getShortsFeed(refresh);
        res.json({ items });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Search + YouTube autocomplete
app.get('/api/suggest', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const historyRows = db
        .prepare(`SELECT query FROM search_history WHERE query LIKE ? ORDER BY searched_at DESC LIMIT 5`)
        .all(`%${q}%`);
    const remote = q ? await getYoutubeSuggestions(q) : [];
    const merged = Array.from(new Set([...historyRows.map((h) => h.query), ...remote])).slice(0, 8);
    res.json({ suggestions: merged, history: historyRows.map((h) => h.query) });
});
app.get('/api/search', async (req, res) => {
    try {
        const q = String(req.query.q || '').trim();
        const filter = String(req.query.filter || 'all');
        const sort = String(req.query.sort || 'relevance');
        if (!q)
            return res.json({ items: [], query: '' });
        db.prepare(`
      INSERT INTO search_history (query, searched_at) VALUES (?, ?)
      ON CONFLICT(query) DO UPDATE SET searched_at = excluded.searched_at
    `).run(q, new Date().toISOString());
        let items = await searchVideosRaw(q, 24, 'search');
        if (filter === 'shorts') {
            items = items.filter((v) => v.isShort || (v.duration > 0 && v.duration <= 65));
        }
        else if (filter === 'long') {
            items = items.filter((v) => v.duration >= 1200);
        }
        else if (filter === 'medium') {
            items = items.filter((v) => v.duration >= 240 && v.duration < 1200);
        }
        if (sort === 'views') {
            items.sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0));
        }
        else if (sort === 'duration') {
            items.sort((a, b) => (b.duration || 0) - (a.duration || 0));
        }
        res.json({ items, query: q });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Full video details (streams, chapters, subtitles, sponsorblock, related)
app.get('/api/video/:id', async (req, res) => {
    try {
        const id = req.params.id;
        const details = await getVideoDetails(id);
        res.json(details);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Comments (loaded separately so player starts instantly)
app.get('/api/video/:id/comments', async (req, res) => {
    try {
        const comments = await getVideoComments(req.params.id);
        res.json({ comments });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
app.post('/api/video/:id/comments', (req, res) => {
    const { text, author } = req.body || {};
    if (!text || !String(text).trim()) {
        return res.status(400).json({ error: 'Comment text is required' });
    }
    const id = `lc_${Date.now()}`;
    const cleanAuthor = String(author || 'You').trim();
    const cleanText = String(text).trim();
    db.prepare(`
    INSERT INTO local_comments (id, video_id, author, text, likes, created_at)
    VALUES (?, ?, ?, ?, 0, ?)
  `).run(id, req.params.id, cleanAuthor, cleanText, new Date().toISOString());
    res.json({
        comment: {
            id,
            author: cleanAuthor,
            text: cleanText,
            likes: 0,
            timeText: 'Just now',
            isLocal: true,
        },
    });
});
// Media stream proxy with full HTTP 206 Range support for smooth scrubbing
app.get('/api/stream', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    if (!rawUrl)
        return res.status(400).send('Missing url');
    let parsed;
    try {
        parsed = new URL(rawUrl);
    }
    catch {
        return res.status(400).send('Invalid url');
    }
    // Only allow YouTube / Google CDN media hosts
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith('googlevideo.com') && !host.endsWith('youtube.com')) {
        return res.status(403).send('Host not allowed');
    }
    const controller = new AbortController();
    req.on('close', () => controller.abort());
    try {
        const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Origin: 'https://www.youtube.com',
            Referer: 'https://www.youtube.com/',
        };
        if (req.headers.range) {
            headers.Range = String(req.headers.range);
        }
        const upstream = await fetch(rawUrl, { headers, signal: controller.signal });
        res.status(upstream.status);
        const forwardHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control'];
        for (const h of forwardHeaders) {
            const val = upstream.headers.get(h);
            if (val)
                res.setHeader(h, val);
        }
        if (!upstream.headers.get('accept-ranges')) {
            res.setHeader('Accept-Ranges', 'bytes');
        }
        if (!upstream.body) {
            return res.end();
        }
        const nodeStream = Readable.fromWeb(upstream.body);
        nodeStream.on('error', () => {
            if (!res.headersSent)
                res.status(502);
            res.end();
        });
        nodeStream.pipe(res);
    }
    catch (err) {
        if (err.name !== 'AbortError' && !res.headersSent) {
            res.status(502).send('Stream proxy error');
        }
    }
});
// Subtitle VTT proxy
app.get('/api/subtitle', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    if (!rawUrl)
        return res.status(400).send('Missing url');
    try {
        const parsed = new URL(rawUrl);
        if (!parsed.hostname.endsWith('youtube.com') && !parsed.hostname.endsWith('googlevideo.com')) {
            return res.status(403).send('Host not allowed');
        }
        const upstream = await fetch(rawUrl);
        const text = await upstream.text();
        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.send(text);
    }
    catch {
        res.status(502).send('Subtitle fetch error');
    }
});
// Channel Profile
app.get('/api/channel/:ref', async (req, res) => {
    try {
        const profile = await getChannelProfile(decodeURIComponent(req.params.ref));
        res.json(profile);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Subscriptions
app.get('/api/subscriptions', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM subscriptions ORDER BY subscribed_at DESC`).all();
    res.json({
        subscriptions: rows.map((r) => ({
            channelId: r.channel_id,
            channelName: r.channel_name,
            channelHandle: r.channel_handle,
            channelAvatar: r.channel_avatar,
            subscriberCount: r.subscriber_count,
            notify: Boolean(r.notify),
            subscribedAt: r.subscribed_at,
        })),
    });
});
app.post('/api/subscriptions', (req, res) => {
    const { channelId, channelName, channelHandle = '', channelAvatar = '', subscriberCount = 0 } = req.body || {};
    if (!channelId || !channelName)
        return res.status(400).json({ error: 'channelId and channelName required' });
    db.prepare(`
    INSERT INTO subscriptions (channel_id, channel_name, channel_handle, channel_avatar, subscriber_count, notify, subscribed_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT(channel_id) DO UPDATE SET channel_name = excluded.channel_name
  `).run(channelId, channelName, channelHandle, channelAvatar, subscriberCount, new Date().toISOString());
    res.json({ subscribed: true });
});
app.patch('/api/subscriptions/:channelId', (req, res) => {
    const { notify } = req.body || {};
    db.prepare(`UPDATE subscriptions SET notify = ? WHERE channel_id = ?`).run(notify ? 1 : 0, req.params.channelId);
    res.json({ ok: true });
});
app.delete('/api/subscriptions/:channelId', (req, res) => {
    db.prepare(`DELETE FROM subscriptions WHERE channel_id = ?`).run(req.params.channelId);
    res.json({ subscribed: false });
});
app.get('/api/subscriptions/feed', async (req, res) => {
    try {
        const refresh = req.query.refresh === 'true';
        const subs = db.prepare(`SELECT * FROM subscriptions`).all();
        if (subs.length === 0)
            return res.json({ items: [] });
        const key = `subs:${subs.map((s) => s.channel_id).sort().join(',')}`;
        if (!refresh) {
            const cached = db.prepare(`SELECT video_ids_json, updated_at FROM feed_queries WHERE query_key = ?`).get(key);
            if (cached && Date.now() - cached.updated_at < 1000 * 60 * 20) {
                const ids = JSON.parse(cached.video_ids_json);
                if (ids.length > 0) {
                    const ph = ids.map(() => '?').join(',');
                    const rows = db.prepare(`SELECT * FROM video_cache WHERE id IN (${ph})`).all(...ids);
                    const map = new Map(rows.map((r) => [r.id, rowToVideoItem(r)]));
                    return res.json({ items: ids.map((id) => map.get(id)).filter(Boolean) });
                }
            }
        }
        const targets = subs.slice(0, 6);
        const profiles = await Promise.allSettled(targets.map((s) => getChannelProfile(s.channel_handle || s.channel_id)));
        const merged = [];
        for (const p of profiles) {
            if (p.status === 'fulfilled') {
                merged.push(...p.value.videos.slice(0, 5));
            }
        }
        merged.sort((a, b) => String(b.uploadDate || '').localeCompare(String(a.uploadDate || '')));
        upsertVideosToCache(merged);
        if (merged.length > 0) {
            db.prepare(`
        INSERT INTO feed_queries (query_key, video_ids_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(query_key) DO UPDATE SET video_ids_json = excluded.video_ids_json, updated_at = excluded.updated_at
      `).run(key, JSON.stringify(merged.map((m) => m.id)), Date.now());
        }
        res.json({ items: merged });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Watch History
app.get('/api/history', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM watch_history ORDER BY watched_at DESC LIMIT 100`).all();
    res.json({
        items: rows.map((r) => ({
            id: r.video_id,
            title: r.title,
            channelId: r.channel_id,
            channelName: r.channel_name,
            thumbnail: r.thumbnail,
            duration: r.duration,
            progressSeconds: r.progress_seconds,
            isShort: Boolean(r.is_short),
            watchedAt: r.watched_at,
        })),
    });
});
app.post('/api/history', (req, res) => {
    const settings = getSettingsObject();
    if (settings.pauseHistory)
        return res.json({ skipped: true });
    const { id, title, channelId, channelName, thumbnail, duration = 0, progressSeconds = 0, isShort = false } = req.body || {};
    if (!id || !title)
        return res.status(400).json({ error: 'id and title required' });
    db.prepare(`
    INSERT INTO watch_history (video_id, title, channel_id, channel_name, thumbnail, duration, progress_seconds, is_short, watched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(video_id) DO UPDATE SET
      progress_seconds = excluded.progress_seconds,
      watched_at = excluded.watched_at,
      duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE watch_history.duration END
  `).run(id, title, channelId || 'unknown', channelName || 'Unknown', thumbnail || '', duration, Math.floor(progressSeconds), isShort ? 1 : 0, new Date().toISOString());
    res.json({ ok: true });
});
app.delete('/api/history/:id', (req, res) => {
    db.prepare(`DELETE FROM watch_history WHERE video_id = ?`).run(req.params.id);
    res.json({ ok: true });
});
app.delete('/api/history', (_req, res) => {
    db.prepare(`DELETE FROM watch_history`).run();
    res.json({ ok: true });
});
// Likes & Dislikes
app.get('/api/likes', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM likes WHERE status = 'like' ORDER BY updated_at DESC`).all();
    res.json({
        items: rows.map((r) => ({
            id: r.video_id,
            title: r.title,
            channelId: r.channel_id,
            channelName: r.channel_name,
            thumbnail: r.thumbnail,
            duration: r.duration,
        })),
    });
});
app.post('/api/likes', (req, res) => {
    const { id, status, title, channelId, channelName, thumbnail, duration = 0 } = req.body || {};
    if (!id)
        return res.status(400).json({ error: 'id required' });
    if (!status) {
        db.prepare(`DELETE FROM likes WHERE video_id = ?`).run(id);
        return res.json({ status: null });
    }
    db.prepare(`
    INSERT INTO likes (video_id, status, title, channel_id, channel_name, thumbnail, duration, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(video_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
  `).run(id, status, title || 'Video', channelId || 'unknown', channelName || 'Creator', thumbnail || '', duration, new Date().toISOString());
    res.json({ status });
});
// Playlists (including Watch Later)
app.get('/api/playlists', (_req, res) => {
    const playlists = db.prepare(`SELECT * FROM playlists ORDER BY is_system DESC, created_at DESC`).all();
    const result = playlists.map((p) => {
        const items = db
            .prepare(`SELECT * FROM playlist_items WHERE playlist_id = ? ORDER BY position ASC, added_at DESC`)
            .all(p.id);
        return {
            id: p.id,
            name: p.name,
            description: p.description,
            isSystem: Boolean(p.is_system),
            itemCount: items.length,
            thumbnail: items[0]?.thumbnail || '',
            items: items.map((i) => ({
                id: i.video_id,
                title: i.title,
                channelId: i.channel_id,
                channelName: i.channel_name,
                thumbnail: i.thumbnail,
                duration: i.duration,
            })),
        };
    });
    res.json({ playlists: result });
});
app.post('/api/playlists', (req, res) => {
    const { name, description = '' } = req.body || {};
    if (!name || !String(name).trim())
        return res.status(400).json({ error: 'Playlist name required' });
    const id = `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    db.prepare(`INSERT INTO playlists (id, name, description, is_system, created_at) VALUES (?, ?, ?, 0, ?)`).run(id, String(name).trim(), String(description).trim(), new Date().toISOString());
    res.json({ id, name: String(name).trim() });
});
app.delete('/api/playlists/:id', (req, res) => {
    db.prepare(`DELETE FROM playlists WHERE id = ? AND is_system = 0`).run(req.params.id);
    res.json({ ok: true });
});
app.post('/api/playlists/:id/items', (req, res) => {
    const { video } = req.body || {};
    if (!video?.id)
        return res.status(400).json({ error: 'video object required' });
    const maxPos = db
        .prepare(`SELECT COALESCE(MAX(position), 0) AS m FROM playlist_items WHERE playlist_id = ?`)
        .get(req.params.id);
    db.prepare(`
    INSERT OR IGNORE INTO playlist_items (playlist_id, video_id, title, channel_id, channel_name, thumbnail, duration, position, added_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(req.params.id, video.id, video.title || 'Video', video.channelId || 'unknown', video.channelName || 'Creator', video.thumbnail || '', video.duration || 0, maxPos.m + 1, new Date().toISOString());
    res.json({ ok: true });
});
app.delete('/api/playlists/:id/items/:videoId', (req, res) => {
    db.prepare(`DELETE FROM playlist_items WHERE playlist_id = ? AND video_id = ?`).run(req.params.id, req.params.videoId);
    res.json({ ok: true });
});
// Downloads
app.get('/api/downloads', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM downloads ORDER BY created_at DESC`).all();
    res.json({
        downloads: rows.map((r) => ({
            id: r.id,
            videoId: r.video_id,
            title: r.title,
            channelName: r.channel_name,
            thumbnail: r.thumbnail,
            formatLabel: r.format_label,
            fileName: r.file_name,
            fileSize: r.file_size,
            status: r.status,
            progress: r.progress,
            error: r.error,
            createdAt: r.created_at,
        })),
    });
});
app.post('/api/downloads', (req, res) => {
    const { videoId, title, channelName, thumbnail, mode = 'video', quality = '1080' } = req.body || {};
    if (!videoId || !title)
        return res.status(400).json({ error: 'videoId and title required' });
    const id = startDownloadJob(videoId, title, channelName || 'Creator', thumbnail || '', mode, quality);
    res.json({ id });
});
app.get('/api/downloads/:id/file', (req, res) => {
    const row = db.prepare(`SELECT file_name FROM downloads WHERE id = ?`).get(req.params.id);
    if (!row?.file_name)
        return res.status(404).send('File not ready');
    const fullPath = path.join(DOWNLOADS_DIR, path.basename(row.file_name));
    if (!fs.existsSync(fullPath))
        return res.status(404).send('File missing');
    res.download(fullPath, row.file_name);
});
app.delete('/api/downloads/:id', (req, res) => {
    const row = db.prepare(`SELECT file_name FROM downloads WHERE id = ?`).get(req.params.id);
    if (row?.file_name) {
        const fullPath = path.join(DOWNLOADS_DIR, path.basename(row.file_name));
        if (fs.existsSync(fullPath))
            fs.unlinkSync(fullPath);
    }
    db.prepare(`DELETE FROM downloads WHERE id = ?`).run(req.params.id);
    res.json({ ok: true });
});
// Settings
app.get('/api/settings', (_req, res) => {
    res.json({ settings: getSettingsObject() });
});
app.patch('/api/settings', (req, res) => {
    const updates = req.body || {};
    const stmt = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
    for (const [k, v] of Object.entries(updates)) {
        stmt.run(k, String(v));
    }
    res.json({ settings: getSettingsObject() });
});
// Serve built frontend if present (production / preview mode)
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
    });
}
app.listen(PORT, '127.0.0.1', () => {
    console.log(`[VeloTube API] Running on http://127.0.0.1:${PORT} (yt-dlp: ${YTDLP_BIN})`);
});
