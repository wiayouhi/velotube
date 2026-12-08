import { loadDotEnv } from './env.js';
loadDotEnv();
import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { Readable } from 'node:stream';
import { db, DOWNLOADS_DIR, ensureAccountWatchLater, extractKeywordsFromTitle, getActiveAccountKey, getCurrentAccountSessionId, getSettingsObject, recordAffinity, runWithAccountSession } from './db.js';
import { getAccountRow, getGoogleEnvConfig, getValidGoogleAccessToken, getPublicAccount, initAccountFromEnv, loginLocalUser, logoutAccount, registerLocalUser, saveGoogleOAuthSession, saveYouTubeCookies, syncWithGoogleOAuthToken, tryExtractBrowserCookies, updateAccountProfile, } from './auth.js';
initAccountFromEnv();
import { innertubeNext, innertubeSearch, innertubeSyncOfficialYouTube } from './innertube.js';
import { YTDLP_BIN, getFeedVideos, getShortsFeed, searchVideosMultiEngine, getVideoDetails, getVideoComments, getChannelProfile, getYoutubeSuggestions, getYtDlpStreamSource, startDownloadJob, rowToVideoItem, upsertVideosToCache, } from './ytdlp.js';
const app = express();
const PORT = Number(process.env.PORT || 4321);
const AUDIO_CACHE_DIR = path.resolve(process.cwd(), 'data', 'audio-cache');
const AUDIO_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const AUDIO_CACHE_MAX_BYTES = 256 * 1024 * 1024;
fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });
const pendingGoogleOAuth = new Map();
const GOOGLE_OAUTH_STATE_TTL = 10 * 60 * 1000;
const audioTranscodeJobs = new Map();
function pruneAudioCache(clearAll = false) {
    const now = Date.now();
    const mp3Files = [];
    let removedFiles = 0;
    let freedBytes = 0;
    for (const entry of fs.readdirSync(AUDIO_CACHE_DIR, { withFileTypes: true })) {
        if (!entry.isFile() || (!entry.name.endsWith('.mp3') && !entry.name.endsWith('.tmp')))
            continue;
        const filePath = path.join(AUDIO_CACHE_DIR, entry.name);
        try {
            const stats = fs.statSync(filePath);
            const expired = now - stats.mtimeMs > AUDIO_CACHE_TTL_MS;
            if (expired || (clearAll && entry.name.endsWith('.mp3'))) {
                fs.unlinkSync(filePath);
                removedFiles++;
                freedBytes += stats.size;
            }
            else if (entry.name.endsWith('.mp3')) {
                mp3Files.push({ path: filePath, mtime: stats.mtimeMs, size: stats.size });
            }
        }
        catch { }
    }
    if (!clearAll) {
        let totalBytes = mp3Files.reduce((sum, file) => sum + file.size, 0);
        for (const file of mp3Files.sort((a, b) => a.mtime - b.mtime)) {
            if (totalBytes <= AUDIO_CACHE_MAX_BYTES)
                break;
            try {
                fs.unlinkSync(file.path);
                totalBytes -= file.size;
                removedFiles++;
                freedBytes += file.size;
            }
            catch { }
        }
    }
    return { removedFiles, freedBytes };
}
const audioCacheCleanupTimer = setInterval(() => pruneAudioCache(), 30 * 60 * 1000);
audioCacheCleanupTimer.unref();
function getOAuthAppUrl() {
    return (process.env.APP_URL?.trim() || `http://127.0.0.1:${PORT}`).replace(/\/+$/, '');
}
function getGoogleOAuthRedirectUri() {
    return process.env.GOOGLE_REDIRECT_URI?.trim() || `http://127.0.0.1:${PORT}/api/auth/google/callback`;
}
function redirectOAuthResult(res, key, value) {
    const url = new URL(getOAuthAppUrl());
    url.searchParams.set(key, value);
    res.redirect(url.toString());
}
function readCookie(req, name) {
    const entry = String(req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
    return entry ? decodeURIComponent(entry.slice(name.length + 1)) : '';
}
app.use(cors());
app.use(express.json({ limit: '4mb' }));
app.use((req, res, next) => {
    if (!req.path.startsWith('/api/'))
        return next();
    const existingId = readCookie(req, 'velotube_session');
    const sessionId = /^[a-f\d-]{36}$/i.test(existingId) ? existingId : crypto.randomUUID();
    if (sessionId !== existingId) {
        const secure = getOAuthAppUrl().startsWith('https://') ? '; Secure' : '';
        res.append('Set-Cookie', `velotube_session=${sessionId}; Max-Age=315360000; Path=/; HttpOnly; SameSite=Lax${secure}`);
    }
    runWithAccountSession(sessionId, next);
});
app.get('/api/session', (_req, res) => {
    res.json({ ok: true });
});
app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ytdlp: YTDLP_BIN, timestamp: Date.now() });
});
// Home / Category / Music Feed with Pagination & Personalization
app.get('/api/feed', async (req, res) => {
    try {
        const category = String(req.query.category || 'all').toLowerCase();
        const refresh = req.query.refresh === 'true';
        const page = Math.max(0, Number(req.query.page || 0));
        if (category === 'shorts') {
            const items = await getShortsFeed(refresh);
            return res.json({ items, category, source: 'ytdlp' });
        }
        const result = await getFeedVideos(category, refresh, page);
        res.json(result);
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
// Search + YouTube autocomplete + Affinity Learning
app.get('/api/suggest', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const accountKey = getActiveAccountKey();
    const historyRows = db
        .prepare(`SELECT query FROM search_history WHERE account_key = ? AND query LIKE ? ORDER BY searched_at DESC LIMIT 6`)
        .all(accountKey, `%${q}%`);
    const remote = q ? await getYoutubeSuggestions(q) : [];
    const merged = Array.from(new Set([...historyRows.map((h) => h.query), ...remote])).slice(0, 8);
    res.json({ suggestions: merged, history: historyRows.map((h) => h.query) });
});
app.get('/api/search', async (req, res) => {
    try {
        const q = String(req.query.q || '').trim();
        const filter = String(req.query.filter || 'all');
        const sort = String(req.query.sort || 'relevance');
        const continuation = req.query.continuation ? String(req.query.continuation) : undefined;
        if (!q && !continuation)
            return res.json({ items: [], query: '', continuation: null });
        if (q && !continuation) {
            db.prepare(`
        INSERT INTO search_history (query, searched_at, account_key) VALUES (?, ?, ?)
        ON CONFLICT(account_key, query) DO UPDATE SET searched_at = excluded.searched_at
      `).run(q, new Date().toISOString(), getActiveAccountKey());
            recordAffinity('topic', q.toLowerCase(), q, 1);
        }
        const result = await searchVideosMultiEngine(q, continuation);
        let items = result.items;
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
        res.json({ items, query: q, continuation: result.continuation, source: result.source });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Full video details (streams, chapters, subtitles, sponsorblock, related/mix)
app.get('/api/video/:id', async (req, res) => {
    try {
        const details = await getVideoDetails(req.params.id);
        res.json(details);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Music / Radio Mix for a video
app.get('/api/video/:id/mix', async (req, res) => {
    try {
        const resMix = await innertubeNext(req.params.id, true);
        res.json({ items: resMix.related });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Paginated Comments (loads 25+ in ~400ms, supports "Load more")
app.get('/api/video/:id/comments', async (req, res) => {
    try {
        const cursor = req.query.cursor ? String(req.query.cursor) : undefined;
        const sort = req.query.sort === 'newest' ? 'newest' : 'top';
        const result = await getVideoComments(req.params.id, cursor, sort);
        res.json(result);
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
    const acct = getPublicAccount();
    const cleanAuthor = String(author || (acct.mode !== 'guest' ? acct.name : 'You')).trim();
    const cleanText = String(text).trim();
    db.prepare(`
    INSERT INTO local_comments (id, video_id, author, text, likes, created_at)
    VALUES (?, ?, ?, ?, 0, ?)
  `).run(id, req.params.id, cleanAuthor, cleanText, new Date().toISOString());
    res.json({
        comment: {
            id,
            author: cleanAuthor,
            authorThumbnail: acct.avatar || '',
            text: cleanText,
            likes: 0,
            timeText: 'Just now',
            isLocal: true,
        },
    });
});
// Affinity Learning Endpoint (Not interested / Hide / Topic boost)
app.post('/api/affinity', (req, res) => {
    const { action, videoId, channelName, title } = req.body || {};
    if (action === 'hide' && videoId) {
        recordAffinity('hidden_video', videoId, videoId, -10);
        if (channelName)
            recordAffinity('channel', channelName.toLowerCase(), channelName, -3);
    }
    else if (action === 'block_channel' && channelName) {
        recordAffinity('blocked_channel', channelName.toLowerCase(), channelName, -50);
    }
    else if (action === 'watch_complete' && title) {
        for (const kw of extractKeywordsFromTitle(title)) {
            recordAffinity('topic', kw, kw, 2.5);
        }
        if (channelName)
            recordAffinity('channel', channelName.toLowerCase(), channelName, 3);
    }
    res.json({ ok: true });
});
app.get('/api/affinity', (_req, res) => {
    const rows = db
        .prepare(`SELECT key, kind, label, score FROM user_affinity WHERE account_key = ? AND score > 0 ORDER BY score DESC LIMIT 15`)
        .all(getActiveAccountKey());
    res.json({ affinities: rows });
});
// Google OAuth 2.0 Direct Redirect Flow (using .env GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET)
app.get('/api/auth/google/start', (req, res) => {
    const { clientId, clientSecret } = getGoogleEnvConfig();
    if (!clientId || !clientSecret) {
        return redirectOAuthResult(res, 'auth_error', 'missing_env_google');
    }
    for (const [state, pending] of pendingGoogleOAuth) {
        if (pending.expiresAt < Date.now())
            pendingGoogleOAuth.delete(state);
    }
    const state = crypto.randomBytes(32).toString('base64url');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    pendingGoogleOAuth.set(state, { expiresAt: Date.now() + GOOGLE_OAUTH_STATE_TTL, codeVerifier });
    const secureCookie = getOAuthAppUrl().startsWith('https://') ? '; Secure' : '';
    res.append('Set-Cookie', `google_oauth_state=${state}; Max-Age=${Math.floor(GOOGLE_OAUTH_STATE_TTL / 1000)}; Path=/api/auth/google/callback; HttpOnly; SameSite=Lax${secureCookie}`);
    const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: getGoogleOAuthRedirectUri(),
        response_type: 'code',
        scope: 'openid email profile https://www.googleapis.com/auth/youtube.readonly',
        access_type: 'offline',
        prompt: 'consent select_account',
        include_granted_scopes: 'true',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
    });
    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});
app.get('/api/auth/google/callback', async (req, res) => {
    const state = String(req.query.state || '');
    const pending = pendingGoogleOAuth.get(state);
    const browserState = readCookie(req, 'google_oauth_state');
    if (state)
        pendingGoogleOAuth.delete(state);
    const secureCookie = getOAuthAppUrl().startsWith('https://') ? '; Secure' : '';
    res.append('Set-Cookie', `google_oauth_state=; Max-Age=0; Path=/api/auth/google/callback; HttpOnly; SameSite=Lax${secureCookie}`);
    if (!pending || pending.expiresAt < Date.now() || browserState !== state) {
        return redirectOAuthResult(res, 'auth_error', 'invalid_oauth_state');
    }
    if (req.query.error) {
        return redirectOAuthResult(res, 'auth_error', 'oauth_cancelled');
    }
    const code = String(req.query.code || '');
    if (!code)
        return redirectOAuthResult(res, 'auth_error', 'oauth_cancelled');
    const { clientId, clientSecret } = getGoogleEnvConfig();
    if (!clientId || !clientSecret)
        return redirectOAuthResult(res, 'auth_error', 'missing_env_google');
    try {
        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                code,
                client_id: clientId,
                client_secret: clientSecret,
                redirect_uri: getGoogleOAuthRedirectUri(),
                code_verifier: pending.codeVerifier,
                grant_type: 'authorization_code',
            }),
        });
        const tokenData = (await tokenRes.json());
        if (!tokenRes.ok || !tokenData.access_token) {
            return redirectOAuthResult(res, 'auth_error', 'token_exchange_failed');
        }
        const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (!profileRes.ok)
            return redirectOAuthResult(res, 'auth_error', 'profile_fetch_failed');
        const profile = (await profileRes.json());
        if (!profile.email || profile.email_verified !== true) {
            return redirectOAuthResult(res, 'auth_error', 'unverified_google_email');
        }
        saveGoogleOAuthSession({
            name: profile.name || 'Google User',
            email: profile.email || '',
            avatar: profile.picture || '',
            accessToken: tokenData.access_token,
            refreshToken: tokenData.refresh_token,
            clientId,
        });
        await syncWithGoogleOAuthToken(tokenData.access_token).catch(() => { });
        db.prepare(`DELETE FROM feed_queries`).run();
        redirectOAuthResult(res, 'auth_ok', 'google');
    }
    catch {
        redirectOAuthResult(res, 'auth_error', 'oauth_error');
    }
});
// Account & Google / YouTube Sync Endpoints
app.get('/api/account', (_req, res) => {
    res.json({ account: getPublicAccount() });
});
app.post('/api/auth/register', (req, res) => {
    try {
        const { email = '', password = '', name = '' } = req.body || {};
        const account = registerLocalUser(String(email), String(password), String(name));
        res.json({ account });
    }
    catch (err) {
        res.status(400).json({ error: err.message });
    }
});
app.post('/api/auth/login', (req, res) => {
    try {
        const { email = '', password = '' } = req.body || {};
        const account = loginLocalUser(String(email), String(password));
        res.json({ account });
    }
    catch (err) {
        res.status(401).json({ error: err.message });
    }
});
app.post('/api/account/update', (req, res) => {
    try {
        const { email, password, name } = req.body || {};
        const account = updateAccountProfile({ email, password, name });
        res.json({ account });
    }
    catch (err) {
        res.status(400).json({ error: err.message });
    }
});
app.post('/api/account/browser-sync', async (req, res) => {
    const browser = (req.body?.browser || 'firefox');
    const result = await tryExtractBrowserCookies(browser);
    if (result.ok) {
        db.prepare(`DELETE FROM feed_queries`).run();
        await innertubeSyncOfficialYouTube().catch(() => { });
    }
    res.status(result.ok ? 200 : 400).json({ ...result, account: getPublicAccount() });
});
app.get('/api/accounts', (_req, res) => {
    const users = db.prepare(`SELECT id, email, name, handle, created_at FROM users ORDER BY created_at DESC`).all();
    res.json({ users, current: getPublicAccount() });
});
app.post('/api/account/switch-guest', (_req, res) => {
    db.prepare(`
    UPDATE account_session
    SET mode = 'guest', name = 'Guest', handle = '@guest', email = '', avatar = '', oauth_token = '', refresh_token = '', cookie_header = '', synced_at = ''
    WHERE session_key = ?
  `).run(getCurrentAccountSessionId());
    db.prepare(`DELETE FROM feed_queries`).run();
    res.json({ account: getPublicAccount() });
});
app.post('/api/cache/clear', (_req, res) => {
    db.prepare(`DELETE FROM feed_queries`).run();
    db.prepare(`UPDATE video_cache SET details_expires_at = 0`).run();
    const audioCache = pruneAudioCache(true);
    res.json({ ok: true, audioCache });
});
// Personalized Daily Mixes (MIX 1 .. MIX 6)
app.get('/api/mixes', async (_req, res) => {
    try {
        const accountKey = getActiveAccountKey();
        const cacheKey = `daily_mixes_v2:${accountKey}`;
        const cached = db
            .prepare(`SELECT video_ids_json, updated_at FROM feed_queries WHERE query_key = ?`)
            .get(cacheKey);
        if (cached && Date.now() - cached.updated_at < 1000 * 60 * 30) {
            return res.json({ mixes: JSON.parse(cached.video_ids_json) });
        }
        const affRows = db
            .prepare(`SELECT label FROM user_affinity WHERE account_key = ? AND kind IN ('topic', 'channel') AND score > 0 ORDER BY score DESC LIMIT 3`)
            .all(accountKey);
        const subRows = db
            .prepare(`SELECT channel_name FROM subscriptions WHERE account_key = ? ORDER BY subscribed_at DESC LIMIT 2`)
            .all(accountKey);
        const seeds = [
            affRows[0]?.label ? `${affRows[0].label} mix` : subRows[0]?.channel_name ? `${subRows[0].channel_name} mix` : 'Thai pop chill hits mix',
            affRows[1]?.label ? `${affRows[1].label} playlist` : subRows[1]?.channel_name ? `${subRows[1].channel_name} mix` : 'Lofi hip hop beats',
            'Indie rock acoustic live session',
            'Synthwave midnight electronic mix',
            'Coding focus ambient soundtrack',
            'Top global trending music hits 2026',
        ];
        const settled = await Promise.allSettled(seeds.map((q) => innertubeSearch(q, undefined, 'music')));
        const mixes = seeds.map((seed, idx) => {
            const r = settled[idx];
            const items = r.status === 'fulfilled' ? r.value.items.slice(0, 14) : [];
            if (items.length > 0)
                upsertVideosToCache(items);
            const artists = Array.from(new Set(items.map((i) => i.channelName).filter(Boolean))).slice(0, 3).join(', ');
            return {
                id: `mix-${idx + 1}`,
                title: `Daily Mix ${idx + 1}`,
                badge: `MIX ${idx + 1}`,
                subtitle: artists || seed,
                thumbnail: items[0]?.thumbnail || '',
                items,
            };
        }).filter((m) => m.items.length > 0);
        if (mixes.length > 0) {
            db.prepare(`
        INSERT INTO feed_queries (query_key, video_ids_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(query_key) DO UPDATE SET video_ids_json = excluded.video_ids_json, updated_at = excluded.updated_at
      `).run(cacheKey, JSON.stringify(mixes), Date.now());
        }
        res.json({ mixes });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
app.post('/api/account/cookies', async (req, res) => {
    try {
        const { cookies = '' } = req.body || {};
        const { hasSapisid } = saveYouTubeCookies(String(cookies));
        if (!hasSapisid) {
            return res.status(400).json({
                error: 'Cookie string was saved, but SAPISID was missing. Export full youtube.com cookies (including SAPISID / __Secure-3PAPISID) for account sync.',
            });
        }
        db.prepare(`DELETE FROM feed_queries`).run();
        const synced = await innertubeSyncOfficialYouTube().catch(() => ({ historyCount: 0, subsCount: 0 }));
        res.json({ account: getPublicAccount(), hasSapisid, synced });
    }
    catch (err) {
        res.status(400).json({ error: err.message });
    }
});
app.post('/api/account/sync', async (_req, res) => {
    try {
        const row = getAccountRow();
        if (row?.mode === 'google_oauth' && row?.oauth_token) {
            const accessToken = await getValidGoogleAccessToken();
            const synced = await syncWithGoogleOAuthToken(accessToken);
            return res.json({ account: getPublicAccount(), synced });
        }
        db.prepare(`DELETE FROM feed_queries`).run();
        const ytSynced = await innertubeSyncOfficialYouTube().catch(() => ({ historyCount: 0, subsCount: 0 }));
        res.json({ account: getPublicAccount(), synced: { refreshedFeed: true, ...ytSynced } });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
app.post('/api/account/logout', (_req, res) => {
    logoutAccount();
    db.prepare(`DELETE FROM feed_queries`).run();
    res.json({ account: getPublicAccount() });
});
const ipv4KeepAliveAgent = new https.Agent({
    keepAlive: true,
    maxSockets: 32,
});
function httpsGetFollowIpv4(targetUrl, headers, onResponse, onError, redirectsLeft = 4) {
    const req = https.get(targetUrl, { family: 4, agent: ipv4KeepAliveAgent, headers }, (upstream) => {
        const code = upstream.statusCode || 0;
        if (code >= 300 && code < 400 && upstream.headers.location && redirectsLeft > 0) {
            upstream.resume();
            httpsGetFollowIpv4(upstream.headers.location, headers, onResponse, onError, redirectsLeft - 1);
            return;
        }
        onResponse(upstream);
    });
    req.on('error', onError);
    return req;
}
function getTranscodedAudioFile(rawUrl, sourceHeaders = {}) {
    const cacheKey = crypto.createHash('sha256').update(rawUrl).digest('hex');
    const outputPath = path.join(AUDIO_CACHE_DIR, `${cacheKey}.mp3`);
    const existingJob = audioTranscodeJobs.get(cacheKey);
    if (existingJob)
        return existingJob;
    try {
        const stats = fs.statSync(outputPath);
        if (Date.now() - stats.mtimeMs < AUDIO_CACHE_TTL_MS) {
            const now = new Date();
            fs.utimesSync(outputPath, now, now);
            return Promise.resolve(outputPath);
        }
        fs.unlinkSync(outputPath);
    }
    catch { }
    const job = new Promise((resolve, reject) => {
        const tempPath = `${outputPath}.${process.pid}.${Date.now()}.tmp`;
        const ffmpegPath = process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
        const ffmpeg = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn', '-sn', '-dn', '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', tempPath], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
        let activeReq = null;
        let settled = false;
        let ffmpegError = '';
        const fail = (reason) => {
            if (settled)
                return;
            settled = true;
            activeReq?.destroy();
            ffmpeg.kill();
            try {
                fs.unlinkSync(tempPath);
            }
            catch { }
            const message = reason instanceof Error ? reason.message : reason || ffmpegError.trim() || 'Audio conversion failed. Check that FFmpeg is installed.';
            reject(new Error(message.slice(0, 240)));
        };
        ffmpeg.stderr.on('data', (chunk) => {
            if (ffmpegError.length < 240)
                ffmpegError += chunk.toString('utf8').slice(0, 240 - ffmpegError.length);
        });
        ffmpeg.on('error', (error) => fail(`FFmpeg could not start: ${error.message}`));
        ffmpeg.on('close', (code) => {
            if (settled)
                return;
            if (code !== 0) {
                fail(`FFmpeg exited with code ${code}: ${ffmpegError.trim() || 'no diagnostic output'}`);
                return;
            }
            try {
                fs.renameSync(tempPath, outputPath);
                pruneAudioCache();
                settled = true;
                resolve(outputPath);
            }
            catch {
                fail();
            }
        });
        const sourceUrl = new URL(rawUrl);
        const contentLength = Number(sourceUrl.searchParams.get('clen') || 0);
        const chunkSize = 512 * 1024;
        const pipeChunk = (start) => {
            const end = contentLength > 0 ? Math.min(contentLength - 1, start + chunkSize - 1) : -1;
            const requestHeaders = { ...sourceHeaders };
            if (!requestHeaders['User-Agent'] && !requestHeaders['user-agent']) {
                requestHeaders['User-Agent'] = rawUrl.includes('c=IOS')
                    ? 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2)'
                    : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';
            }
            if (contentLength > 0 && !sourceUrl.searchParams.has('range')) {
                requestHeaders.Range = `bytes=${start}-${end}`;
            }
            activeReq = httpsGetFollowIpv4(rawUrl, requestHeaders, (upstream) => {
                const status = upstream.statusCode || 502;
                if (status < 200 || status >= 300) {
                    upstream.resume();
                    fail(`Audio source request failed with HTTP ${status}.`);
                    return;
                }
                upstream.on('error', fail);
                if (contentLength > 0 && !sourceUrl.searchParams.has('range')) {
                    upstream.once('end', () => {
                        if (end + 1 < contentLength)
                            pipeChunk(end + 1);
                        else
                            ffmpeg.stdin.end();
                    });
                    upstream.pipe(ffmpeg.stdin, { end: false });
                }
                else {
                    upstream.pipe(ffmpeg.stdin);
                }
            }, fail);
        };
        pipeChunk(0);
    }).finally(() => audioTranscodeJobs.delete(cacheKey));
    audioTranscodeJobs.set(cacheKey, job);
    return job;
}
// High-speed IPv4 Keep-Alive HTTP 206 Range proxy using YouTube &range= chunking
app.get('/api/stream', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    const videoId = String(req.query.videoId || '');
    const formatId = String(req.query.itag || '');
    let streamUrl = rawUrl;
    let sourceHeaders = {};
    if (videoId && formatId) {
        if (!/^[\w-]{11}$/.test(videoId) || !/^[\w.-]+$/.test(formatId)) {
            return res.status(400).send('Invalid video or format id');
        }
        try {
            const source = await getYtDlpStreamSource(videoId, formatId);
            streamUrl = source.url;
            sourceHeaders = source.headers;
        }
        catch (error) {
            return res.status(502).send(error.message);
        }
    }
    if (!streamUrl)
        return res.status(400).send('Missing url');
    let parsed;
    try {
        parsed = new URL(streamUrl);
    }
    catch {
        return res.status(400).send('Invalid url');
    }
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith('googlevideo.com') && !host.endsWith('youtube.com')) {
        return res.status(403).send('Host not allowed');
    }
    let activeReq = null;
    res.on('close', () => {
        if (!res.writableEnded)
            activeReq?.destroy();
    });
    const clenParam = Number(parsed.searchParams.get('clen') || 0);
    const mimeParam = parsed.searchParams.get('mime') || '';
    const rangeHeader = String(req.headers.range || '');
    // Fast bounded chunking when clen is known (YouTube CDN &range= over IPv4 keep-alive avoids throttling!)
    if (clenParam > 0 && !parsed.searchParams.has('range')) {
        let start = 0;
        let end = Math.min(clenParam - 1, 262143); // 256KB initial burst for fast start
        if (rangeHeader.startsWith('bytes=')) {
            const [sStr, eStr] = rangeHeader.replace('bytes=', '').split('-');
            start = Math.max(0, Number(sStr) || 0);
            const requestedEnd = eStr ? Number(eStr) : start + (start === 0 ? 262143 : 524287);
            end = Math.min(clenParam - 1, Math.min(requestedEnd, start + 524287));
        }
        if (start >= clenParam) {
            return res.status(416).setHeader('Content-Range', `bytes */${clenParam}`).end();
        }
        const headers = { ...sourceHeaders };
        if (!headers['User-Agent'] && !headers['user-agent']) {
            headers['User-Agent'] = streamUrl.includes('c=IOS')
                ? 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2)'
                : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';
        }
        headers.Range = `bytes=${start}-${end}`;
        activeReq = httpsGetFollowIpv4(streamUrl, headers, (upstream) => {
            const status = upstream.statusCode || 502;
            const contentRange = String(upstream.headers['content-range'] || '');
            if (status !== 206 || !contentRange.startsWith(`bytes ${start}-`)) {
                upstream.resume();
                if (!res.headersSent)
                    res.status(status >= 400 ? status : 502).end();
                return;
            }
            res.status(206);
            res.setHeader('Content-Type', mimeParam || String(upstream.headers['content-type'] || 'video/mp4'));
            res.setHeader('Content-Range', contentRange);
            res.setHeader('Content-Length', String(upstream.headers['content-length'] || end - start + 1));
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            if (req.method === 'HEAD') {
                upstream.resume();
                return res.end();
            }
            upstream.pipe(res);
        }, () => {
            if (!res.headersSent)
                res.status(502).send('Stream proxy error');
        });
        return;
    }
    // Standard pass-through over IPv4 keep-alive when clen is absent
    const headers = { ...sourceHeaders };
    if (!headers['User-Agent'] && !headers['user-agent']) {
        headers['User-Agent'] = streamUrl.includes('c=IOS')
            ? 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2)'
            : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';
    }
    if (rangeHeader)
        headers.Range = rangeHeader;
    activeReq = httpsGetFollowIpv4(streamUrl, headers, (upstream) => {
        res.status(upstream.statusCode || 200);
        for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control']) {
            const val = upstream.headers[h];
            if (val)
                res.setHeader(h, val);
        }
        if (!upstream.headers['accept-ranges'])
            res.setHeader('Accept-Ranges', 'bytes');
        upstream.pipe(res);
    }, () => {
        if (!res.headersSent)
            res.status(502).send('Stream proxy error');
    });
});
app.get('/api/audio', async (req, res) => {
    const videoId = String(req.query.videoId || '');
    const formatId = String(req.query.itag || '');
    if (!/^[\w-]{11}$/.test(videoId) || !/^[\w.-]+$/.test(formatId)) {
        return res.status(400).send('Invalid video or format id');
    }
    try {
        const source = await getYtDlpStreamSource(videoId, formatId);
        const parsed = new URL(source.url);
        const host = parsed.hostname.toLowerCase();
        if (!host.endsWith('googlevideo.com') && !host.endsWith('youtube.com')) {
            return res.status(403).send('Host not allowed');
        }
        const filePath = await getTranscodedAudioFile(source.url, source.headers);
        if (res.destroyed)
            return;
        const fileSize = fs.statSync(filePath).size;
        const range = String(req.headers.range || '').match(/^bytes=(\d*)-(\d*)$/);
        let start = 0;
        let end = fileSize - 1;
        if (range) {
            if (range[1])
                start = Number(range[1]);
            if (range[2])
                end = Number(range[2]);
            if (!range[1] && range[2])
                start = Math.max(0, fileSize - Number(range[2]));
            end = Math.min(end, fileSize - 1);
            if (start >= fileSize || start > end) {
                return res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
            }
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        }
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', String(end - start + 1));
        const stream = fs.createReadStream(filePath, { start, end });
        stream.on('error', () => {
            if (!res.headersSent)
                res.status(500).end();
            else
                res.destroy();
        });
        stream.pipe(res);
    }
    catch (error) {
        if (!res.headersSent)
            res.status(502).json({ error: error.message });
    }
});
app.get('/api/hls/master', async (req, res) => {
    const videoId = String(req.query.videoId || '');
    const audioFormatId = String(req.query.audioItag || '');
    const videoFormatIds = (Array.isArray(req.query.videoItag) ? req.query.videoItag : [req.query.videoItag])
        .map(String)
        .filter(Boolean);
    if (!/^[\w-]{11}$/.test(videoId) || !/^[\w.-]+$/.test(audioFormatId) || videoFormatIds.length === 0) {
        return res.status(400).send('Invalid live HLS formats');
    }
    try {
        const [audioSource, videoSources] = await Promise.all([
            getYtDlpStreamSource(videoId, audioFormatId),
            Promise.all(videoFormatIds.map((formatId) => getYtDlpStreamSource(videoId, formatId))),
        ]);
        const audioUrl = `/api/hls?url=${encodeURIComponent(audioSource.url)}`;
        const lines = [
            '#EXTM3U',
            '#EXT-X-VERSION:4',
            '#EXT-X-INDEPENDENT-SEGMENTS',
            `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,URI="${audioUrl}"`,
        ];
        for (const source of videoSources) {
            const bandwidth = Math.max(500000, Math.round((source.bitrate + audioSource.bitrate) * 1000));
            const resolution = source.width > 0 && source.height > 0 ? `,RESOLUTION=${source.width}x${source.height}` : '';
            lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth}${resolution},AUDIO="audio"`, `/api/hls?url=${encodeURIComponent(source.url)}`);
        }
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(lines.join('\n'));
    }
    catch (error) {
        res.status(502).send(error.message);
    }
});
app.get('/api/hls', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    if (!rawUrl)
        return res.status(400).send('Missing url');
    let parsedUrl;
    try {
        parsedUrl = new URL(rawUrl);
    }
    catch {
        return res.status(400).send('Invalid url');
    }
    const host = parsedUrl.hostname.toLowerCase();
    if (!host.endsWith('googlevideo.com') && !host.endsWith('youtube.com')) {
        return res.status(403).send('Host not allowed');
    }
    const headers = {
        'User-Agent': rawUrl.includes('c=IOS')
            ? 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)'
            : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    };
    if (req.headers.range)
        headers.Range = String(req.headers.range);
    try {
        const upstream = await fetch(rawUrl, { headers, signal: AbortSignal.timeout(30000) });
        const contentType = upstream.headers.get('content-type') || '';
        const isManifest = contentType.includes('mpegurl') || /\.m3u8(?:$|[?#])/i.test(parsedUrl.pathname);
        if (!upstream.ok) {
            res.status(upstream.status);
            if (upstream.body)
                Readable.fromWeb(upstream.body).pipe(res);
            else
                res.end();
            return;
        }
        if (isManifest) {
            const manifest = await upstream.text();
            const baseUrl = upstream.url || rawUrl;
            const rewriteUri = (uri) => {
                if (/^(data:|skd:)/i.test(uri))
                    return uri;
                if (uri.startsWith('/api/hls?'))
                    return uri;
                try {
                    const absoluteUrl = new URL(uri, baseUrl);
                    return `/api/hls?url=${encodeURIComponent(absoluteUrl.toString())}`;
                }
                catch {
                    return uri;
                }
            };
            const rewritten = manifest
                .split(/\r?\n/)
                .map((line) => {
                const trimmed = line.trim();
                if (!trimmed)
                    return line;
                if (trimmed.startsWith('#')) {
                    return line.replace(/URI="([^"]+)"/g, (_match, uri) => `URI="${rewriteUri(uri)}"`);
                }
                return rewriteUri(trimmed);
            })
                .join('\n');
            res.status(200).setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            return res.send(rewritten);
        }
        res.status(upstream.status);
        if (contentType)
            res.setHeader('Content-Type', contentType);
        for (const header of ['content-range', 'accept-ranges', 'cache-control']) {
            const value = upstream.headers.get(header);
            if (value)
                res.setHeader(header, value);
        }
        res.setHeader('Cache-Control', upstream.headers.get('cache-control') || 'no-store');
        if (!upstream.body)
            return res.end();
        const mediaStream = Readable.fromWeb(upstream.body);
        mediaStream.on('error', () => res.destroy());
        mediaStream.pipe(res);
    }
    catch {
        if (!res.headersSent)
            res.status(502).send('HLS proxy error');
        else
            res.destroy();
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
    const rows = db.prepare(`SELECT * FROM subscriptions WHERE account_key = ? ORDER BY subscribed_at DESC`).all(getActiveAccountKey());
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
    INSERT INTO subscriptions (account_key, channel_id, channel_name, channel_handle, channel_avatar, subscriber_count, notify, subscribed_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT(account_key, channel_id) DO UPDATE SET channel_name = excluded.channel_name
  `).run(getActiveAccountKey(), channelId, channelName, channelHandle, channelAvatar, subscriberCount, new Date().toISOString());
    recordAffinity('channel', channelName.toLowerCase(), channelName, 5);
    res.json({ subscribed: true });
});
app.patch('/api/subscriptions/:channelId', (req, res) => {
    const { notify } = req.body || {};
    db.prepare(`UPDATE subscriptions SET notify = ? WHERE account_key = ? AND channel_id = ?`).run(notify ? 1 : 0, getActiveAccountKey(), req.params.channelId);
    res.json({ ok: true });
});
app.delete('/api/subscriptions/:channelId', (req, res) => {
    db.prepare(`DELETE FROM subscriptions WHERE account_key = ? AND channel_id = ?`).run(getActiveAccountKey(), req.params.channelId);
    res.json({ subscribed: false });
});
app.get('/api/subscriptions/feed', async (req, res) => {
    try {
        const refresh = req.query.refresh === 'true';
        const accountKey = getActiveAccountKey();
        const subs = db.prepare(`SELECT * FROM subscriptions WHERE account_key = ?`).all(accountKey);
        if (subs.length === 0)
            return res.json({ items: [] });
        const key = `subs:${accountKey}:${subs.map((s) => s.channel_id).sort().join(',')}`;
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
                merged.push(...p.value.videos.slice(0, 6));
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
// Watch History + Affinity Learning
app.get('/api/history', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM watch_history WHERE account_key = ? ORDER BY watched_at DESC LIMIT 120`).all(getActiveAccountKey());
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
    INSERT INTO watch_history (account_key, video_id, title, channel_id, channel_name, thumbnail, duration, progress_seconds, is_short, watched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_key, video_id) DO UPDATE SET
      progress_seconds = excluded.progress_seconds,
      watched_at = excluded.watched_at,
      duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE watch_history.duration END
  `).run(getActiveAccountKey(), id, title, channelId || 'unknown', channelName || 'Unknown', thumbnail || '', duration, Math.floor(progressSeconds), isShort ? 1 : 0, new Date().toISOString());
    // Learn from watch behavior
    if (progressSeconds >= 10) {
        if (channelName && channelName !== 'Unknown') {
            recordAffinity('channel', channelName.toLowerCase(), channelName, 0.5);
        }
        for (const kw of extractKeywordsFromTitle(title)) {
            recordAffinity('topic', kw, kw, 0.35);
        }
    }
    res.json({ ok: true });
});
app.delete('/api/history/:id', (req, res) => {
    db.prepare(`DELETE FROM watch_history WHERE account_key = ? AND video_id = ?`).run(getActiveAccountKey(), req.params.id);
    res.json({ ok: true });
});
app.delete('/api/history', (_req, res) => {
    db.prepare(`DELETE FROM watch_history WHERE account_key = ?`).run(getActiveAccountKey());
    res.json({ ok: true });
});
// Likes & Dislikes + Affinity Learning
app.get('/api/likes', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM likes WHERE account_key = ? AND status = 'like' ORDER BY updated_at DESC`).all(getActiveAccountKey());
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
    const accountKey = getActiveAccountKey();
    if (!status) {
        db.prepare(`DELETE FROM likes WHERE account_key = ? AND video_id = ?`).run(accountKey, id);
        return res.json({ status: null });
    }
    db.prepare(`
    INSERT INTO likes (account_key, video_id, status, title, channel_id, channel_name, thumbnail, duration, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_key, video_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
  `).run(accountKey, id, status, title || 'Video', channelId || 'unknown', channelName || 'Creator', thumbnail || '', duration, new Date().toISOString());
    const delta = status === 'like' ? 4 : -4;
    if (channelName)
        recordAffinity('channel', channelName.toLowerCase(), channelName, delta);
    if (title) {
        for (const kw of extractKeywordsFromTitle(title)) {
            recordAffinity('topic', kw, kw, delta / 2);
        }
    }
    res.json({ status });
});
// Playlists
app.get('/api/playlists', (_req, res) => {
    const accountKey = getActiveAccountKey();
    ensureAccountWatchLater(accountKey);
    const playlists = db.prepare(`SELECT * FROM playlists WHERE account_key = ? ORDER BY is_system DESC, created_at DESC`).all(accountKey);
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
    const accountKey = getActiveAccountKey();
    const id = `pl_${accountKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    db.prepare(`INSERT INTO playlists (id, name, description, is_system, created_at, account_key) VALUES (?, ?, ?, 0, ?, ?)`).run(id, String(name).trim(), String(description).trim(), new Date().toISOString(), accountKey);
    res.json({ id, name: String(name).trim() });
});
app.delete('/api/playlists/:id', (req, res) => {
    const accountKey = getActiveAccountKey();
    const playlist = db.prepare(`SELECT id FROM playlists WHERE id = ? AND account_key = ? AND is_system = 0`).get(req.params.id, accountKey);
    if (!playlist)
        return res.status(404).json({ error: 'Playlist not found' });
    db.prepare(`DELETE FROM playlist_items WHERE playlist_id = ?`).run(req.params.id);
    db.prepare(`DELETE FROM playlists WHERE id = ? AND account_key = ? AND is_system = 0`).run(req.params.id, accountKey);
    res.json({ ok: true });
});
function resolvePlaylistId(rawId, accountKey) {
    if (rawId === 'watch-later' && accountKey !== 'guest') {
        ensureAccountWatchLater(accountKey);
        return `watch-later:${accountKey}`;
    }
    return rawId;
}
app.post('/api/playlists/:id/items', (req, res) => {
    const { video } = req.body || {};
    if (!video?.id)
        return res.status(400).json({ error: 'video object required' });
    const accountKey = getActiveAccountKey();
    const targetPlaylistId = resolvePlaylistId(req.params.id, accountKey);
    const playlist = db.prepare(`SELECT id FROM playlists WHERE id = ? AND account_key = ?`).get(targetPlaylistId, accountKey);
    if (!playlist)
        return res.status(404).json({ error: 'Playlist not found' });
    const maxPos = db
        .prepare(`SELECT COALESCE(MAX(position), 0) AS m FROM playlist_items WHERE playlist_id = ?`)
        .get(targetPlaylistId);
    db.prepare(`
    INSERT OR IGNORE INTO playlist_items (playlist_id, video_id, title, channel_id, channel_name, thumbnail, duration, position, added_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(targetPlaylistId, video.id, video.title || 'Video', video.channelId || 'unknown', video.channelName || 'Creator', video.thumbnail || '', video.duration || 0, maxPos.m + 1, new Date().toISOString());
    res.json({ ok: true });
});
app.delete('/api/playlists/:id/items/:videoId', (req, res) => {
    const accountKey = getActiveAccountKey();
    const targetPlaylistId = resolvePlaylistId(req.params.id, accountKey);
    const playlist = db.prepare(`SELECT id FROM playlists WHERE id = ? AND account_key = ?`).get(targetPlaylistId, accountKey);
    if (!playlist)
        return res.status(404).json({ error: 'Playlist not found' });
    db.prepare(`DELETE FROM playlist_items WHERE playlist_id = ? AND video_id = ?`).run(targetPlaylistId, req.params.videoId);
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
// Serve built frontend if present
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { dotfiles: 'allow' }));
    app.get('/favicon.ico', (_req, res) => res.status(204).end());
    app.get('/{*splat}', (_req, res) => {
        res.sendFile('index.html', { root: distDir, dotfiles: 'allow' });
    });
}
const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => {
    console.log(`[VeloTube API] Running on http://${HOST}:${PORT} (yt-dlp: ${YTDLP_BIN})`);
});
