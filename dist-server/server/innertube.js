import { buildInnertubeAuthHeaders } from './auth.js';
import { db, getActiveAccountKey } from './db.js';
const WEB_CONTEXT = {
    client: {
        clientName: 'WEB',
        clientVersion: '2.20260101.00.00',
        hl: 'en',
        gl: 'TH',
    },
};
const MUSIC_CONTEXT = {
    client: {
        clientName: 'WEB_REMIX',
        clientVersion: '1.20260101.01.00',
        hl: 'en',
        gl: 'TH',
    },
};
const IOS_CONTEXT = {
    client: {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '18.3.2',
        hl: 'en',
        gl: 'TH',
    },
};
const IOS_UA = 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)';
const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';
async function postInnertube(host, endpoint, body, timeoutMs = 7000, clientMode = host === 'music' ? 'music' : 'web') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const authHeaders = clientMode === 'ios' ? {} : buildInnertubeAuthHeaders();
    const ctx = clientMode === 'ios' ? IOS_CONTEXT : clientMode === 'music' ? MUSIC_CONTEXT : WEB_CONTEXT;
    try {
        const res = await fetch(`https://${host}.youtube.com/youtubei/v1/${endpoint}`, {
            method: 'POST',
            signal: controller.signal,
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': clientMode === 'ios' ? IOS_UA : WEB_UA,
                ...authHeaders,
            },
            body: JSON.stringify({ context: ctx, ...body }),
        });
        if (!res.ok)
            throw new Error(`Innertube ${endpoint} HTTP ${res.status}`);
        return res.json();
    }
    finally {
        clearTimeout(timer);
    }
}
function normalizeThumb(url, videoId) {
    if (!url)
        return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    const clean = url.startsWith('//') ? `https:${url}` : url;
    return clean.startsWith('http') ? clean : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}
export function parseDurationTextToSec(text) {
    if (!text)
        return 0;
    const clean = text.trim();
    if (!/^\d+(?::\d{2}){1,2}$/.test(clean))
        return 0;
    const parts = clean.split(':').map(Number);
    if (parts.length === 3)
        return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return parts[0] * 60 + parts[1];
}
function parseCompactViews(text) {
    if (!text)
        return 0;
    const m = text.replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i);
    if (!m)
        return 0;
    const num = parseFloat(m[1]);
    const unit = (m[2] || '').toUpperCase();
    if (unit === 'B')
        return Math.round(num * 1_000_000_000);
    if (unit === 'M')
        return Math.round(num * 1_000_000);
    if (unit === 'K')
        return Math.round(num * 1_000);
    return Math.round(num);
}
function parseChaptersFromDescription(description, totalDuration) {
    const lines = description.split(/\r?\n/);
    const found = [];
    const regex = /(?:^|\s)((?:\d{1,2}:)?\d{1,2}:\d{2})\s+[-–—]?\s*(.+)$/;
    for (const line of lines) {
        const m = line.trim().match(regex);
        if (!m)
            continue;
        const secs = parseDurationTextToSec(m[1]);
        const title = m[2].trim();
        if (title && (found.length > 0 || secs === 0 || secs < 60)) {
            found.push({ title, start_time: secs });
        }
    }
    if (found.length < 2)
        return [];
    return found.map((c, idx) => ({
        title: c.title,
        start_time: c.start_time,
        end_time: found[idx + 1]?.start_time || totalDuration || c.start_time + 60,
    }));
}
/**
 * Fast stream & metadata extractor via YouTube Innertube /player (IOS client ~450ms).
 * Prefers H.264 (avc1) MP4 streams for instant hardware decode without audio-ahead stalls.
 */
export async function innertubePlayer(videoId) {
    const data = await postInnertube('www', 'player', { videoId, racyCheckOk: true, contentCheckOk: true }, 6000, 'ios');
    if (data?.playabilityStatus?.status !== 'OK')
        return null;
    const vd = data.videoDetails || {};
    const sd = data.streamingData || {};
    const liveManifestUrl = String(sd.hlsManifestUrl || '');
    const rawFormats = [...(sd.formats || []), ...(sd.adaptiveFormats || [])];
    if (rawFormats.length === 0 && !liveManifestUrl)
        return null;
    const muxedFormats = [];
    const videoFormats = [];
    const audioFormats = [];
    for (const f of rawFormats) {
        if (!f.url)
            continue;
        const mime = String(f.mimeType || '');
        const codecMatch = mime.match(/codecs="([^"]+)"/);
        const codecs = codecMatch ? codecMatch[1] : '';
        const isVideoMime = mime.startsWith('video/');
        const isAudioMime = mime.startsWith('audio/');
        const isMuxed = isVideoMime && codecs.includes(',');
        const ext = mime.includes('mp4') ? (isAudioMime ? 'm4a' : 'mp4') : 'webm';
        const height = Number(f.height || 0);
        const fps = Number(f.fps || 30);
        const item = {
            itag: String(f.itag || ''),
            label: height ? `${height}p${fps > 30 ? Math.round(fps) : ''}` : f.audioQuality || 'Audio',
            height,
            fps,
            ext,
            vcodec: isVideoMime ? codecs.split(',')[0].trim() : 'none',
            acodec: isAudioMime ? codecs : isMuxed ? codecs.split(',')[1]?.trim() || 'mp4a' : 'none',
            url: String(f.url),
            filesize: Number(f.contentLength || 0),
            isMuxed,
            isAudioOnly: isAudioMime,
        };
        if (isMuxed)
            muxedFormats.push(item);
        else if (isVideoMime && height >= 144)
            videoFormats.push(item);
        else if (isAudioMime)
            audioFormats.push(item);
    }
    // Deduplicate video formats preferring H.264 (avc1) over vp9/av01 so browsers decode instantly!
    const dedupVideo = new Map();
    const codecScore = (vc) => vc.startsWith('avc1') ? 4 : vc.startsWith('vp9') || vc.startsWith('vp09') ? 2 : 1;
    for (const vf of videoFormats) {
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
    if (sortedVideo.length === 0 && sortedMuxed.length === 0 && !liveManifestUrl)
        return null;
    const rawSubs = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const subtitles = rawSubs.slice(0, 8).map((t) => ({
        lang: String(t.languageCode || 'en'),
        label: String(t.name?.simpleText || t.name?.runs?.[0]?.text || t.languageCode || 'CC'),
        url: String(t.baseUrl || '') + '&fmt=vtt',
        isAuto: t.kind === 'asr',
    })).filter((s) => s.url.startsWith('http'));
    const duration = Number(vd.lengthSeconds || 0);
    const description = String(vd.shortDescription || '');
    const thumbs = vd.thumbnail?.thumbnails || [];
    const thumbnail = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    const video = {
        id: String(vd.videoId || videoId),
        title: String(vd.title || 'Untitled'),
        channelId: String(vd.channelId || 'unknown'),
        channelName: String(vd.author || 'Creator'),
        thumbnail,
        duration,
        durationText: duration > 0 ? `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, '0')}` : '',
        viewCount: Number(vd.viewCount || 0),
        uploadDate: String(data?.microformat?.playerMicroformatRenderer?.publishDate || '').replace(/-/g, ''),
        category: String(data?.microformat?.playerMicroformatRenderer?.category || 'all').toLowerCase().includes('music')
            ? 'music'
            : 'all',
        isLive: Boolean(vd.isLiveContent && duration === 0),
    };
    return {
        video,
        description,
        tags: Array.isArray(vd.keywords) ? vd.keywords.slice(0, 12).map(String) : [],
        chapters: parseChaptersFromDescription(description, duration),
        subtitles,
        muxedFormats: sortedMuxed,
        videoFormats: sortedVideo,
        audioFormats: sortedAudio.slice(0, 3),
        liveManifestUrl: vd.isLiveContent ? liveManifestUrl : '',
        playbackTrackingUrl: data?.playbackTracking?.videostatsPlaybackUrl?.baseUrl,
    };
}
function parseLockupViewModel(lvm, category = 'all') {
    if (!lvm || !lvm.contentId)
        return null;
    if (lvm.contentType && lvm.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO')
        return null;
    const id = String(lvm.contentId);
    const title = String(lvm.metadata?.lockupMetadataViewModel?.title?.content || '').trim();
    if (!title)
        return null;
    const rows = lvm.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
    const channelName = String(rows[0]?.metadataParts?.[0]?.text?.content || 'Creator');
    const metaParts = rows[1]?.metadataParts || [];
    const viewStr = metaParts[0]?.text?.content || '';
    const dateStr = metaParts[1]?.text?.content || '';
    const overlays = lvm.contentImage?.thumbnailViewModel?.overlays || [];
    let durationText = '';
    let isLive = false;
    for (const ov of overlays) {
        const badges = ov?.thumbnailBottomOverlayViewModel?.badges || [];
        for (const b of badges) {
            const txt = b?.thumbnailBadgeViewModel?.text;
            if (txt) {
                if (String(txt).toUpperCase() === 'LIVE')
                    isLive = true;
                durationText = String(txt);
            }
        }
        const oldBadge = ov?.thumbnailOverlayTimeStatusRenderer?.text?.simpleText;
        if (oldBadge)
            durationText = String(oldBadge);
    }
    const thumbSources = lvm.contentImage?.thumbnailViewModel?.image?.sources || [];
    const thumbnail = normalizeThumb(thumbSources[thumbSources.length - 1]?.url, id);
    const channelAvatar = lvm.metadata?.lockupMetadataViewModel?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources?.[0]?.url ||
        '';
    const duration = parseDurationTextToSec(durationText);
    return {
        id,
        title,
        channelId: 'unknown',
        channelName,
        channelAvatar,
        thumbnail,
        duration,
        durationText: isLive ? 'LIVE' : durationText,
        viewCount: parseCompactViews(viewStr),
        uploadDate: dateStr,
        category,
        isLive,
        isShort: duration > 0 && duration <= 60 && title.toLowerCase().includes('#short'),
    };
}
function parseVideoRenderer(vr, category = 'all') {
    if (!vr || !vr.videoId)
        return null;
    const id = String(vr.videoId);
    const title = vr.title?.runs?.map((r) => r.text).join('') ||
        vr.title?.simpleText ||
        'Untitled';
    const channelRun = vr.ownerText?.runs?.[0] || vr.shortBylineText?.runs?.[0] || vr.longBylineText?.runs?.[0];
    const channelName = String(channelRun?.text || 'Creator');
    const channelId = String(channelRun?.navigationEndpoint?.browseEndpoint?.browseId || 'unknown');
    const channelHandle = String(channelRun?.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl || '').replace(/^\//, '');
    const durationText = String(vr.lengthText?.simpleText ||
        vr.thumbnailOverlays?.find((o) => o.thumbnailOverlayTimeStatusRenderer)?.thumbnailOverlayTimeStatusRenderer?.text?.simpleText ||
        '');
    const isLive = durationText.toUpperCase() === 'LIVE' ||
        Boolean(vr.badges?.some((b) => b.metadataBadgeRenderer?.style?.includes('LIVE')));
    const viewText = vr.viewCountText?.simpleText ||
        vr.viewCountText?.runs?.map((r) => r.text).join('') ||
        vr.shortViewCountText?.simpleText ||
        '';
    const thumbs = vr.thumbnail?.thumbnails || [];
    const thumbnail = normalizeThumb(thumbs[thumbs.length - 1]?.url, id);
    const channelAvatar = vr.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.thumbnail?.thumbnails?.[0]?.url || '';
    const duration = parseDurationTextToSec(durationText);
    return {
        id,
        title,
        channelId,
        channelName,
        channelHandle,
        channelAvatar,
        thumbnail,
        duration,
        durationText: isLive ? 'LIVE' : durationText,
        viewCount: parseCompactViews(viewText),
        uploadDate: String(vr.publishedTimeText?.simpleText || ''),
        category,
        isLive,
        isShort: Boolean(vr.navigationEndpoint?.reelWatchEndpoint ||
            (duration > 0 && duration <= 62 && title.toLowerCase().includes('#short'))),
    };
}
function extractVideosDeep(node, out, seen, category = 'all') {
    if (!node || typeof node !== 'object')
        return;
    if (Array.isArray(node)) {
        for (const item of node)
            extractVideosDeep(item, out, seen, category);
        return;
    }
    if (node.lockupViewModel) {
        const parsed = parseLockupViewModel(node.lockupViewModel, category);
        if (parsed && !seen.has(parsed.id)) {
            seen.add(parsed.id);
            out.push(parsed);
        }
        return;
    }
    const renderer = node.videoRenderer || node.compactVideoRenderer || node.gridVideoRenderer || node.playlistVideoRenderer;
    if (renderer) {
        const parsed = parseVideoRenderer(renderer, category);
        if (parsed && !seen.has(parsed.id)) {
            seen.add(parsed.id);
            out.push(parsed);
        }
        return;
    }
    if (node.shortsLockupViewModel) {
        const sl = node.shortsLockupViewModel;
        const rw = sl.onTap?.innertubeCommand?.reelWatchEndpoint;
        const id = String(rw?.videoId || '');
        if (id && !seen.has(id)) {
            seen.add(id);
            const title = sl.overlayMetadata?.primaryText?.content ||
                String(sl.accessibilityText || 'Short').split(',')[0] ||
                'Short';
            const viewsText = sl.overlayMetadata?.secondaryText?.content || '';
            const thumb = rw?.thumbnail?.thumbnails?.[0]?.url ||
                sl.thumbnailViewModel?.thumbnailViewModel?.image?.sources?.[0]?.url ||
                `https://i.ytimg.com/vi/${id}/frame0.jpg`;
            out.push({
                id,
                title: String(title),
                channelId: 'unknown',
                channelName: 'Creator',
                thumbnail: normalizeThumb(thumb, id),
                duration: 45,
                durationText: 'Short',
                viewCount: parseCompactViews(viewsText),
                isShort: true,
                category: 'shorts',
            });
        }
        return;
    }
    if (node.reelItemRenderer?.videoId) {
        const r = node.reelItemRenderer;
        const id = String(r.videoId);
        if (!seen.has(id)) {
            seen.add(id);
            out.push({
                id,
                title: String(r.headline?.simpleText || 'Short'),
                channelId: 'unknown',
                channelName: 'Creator',
                thumbnail: r.thumbnail?.thumbnails?.[0]?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
                duration: 45,
                durationText: 'Short',
                isShort: true,
                category: 'shorts',
            });
        }
        return;
    }
    for (const val of Object.values(node)) {
        if (val && typeof val === 'object')
            extractVideosDeep(val, out, seen, category);
    }
}
function findFirstContinuation(obj) {
    if (!obj || typeof obj !== 'object')
        return null;
    if (obj.continuationCommand?.token)
        return String(obj.continuationCommand.token);
    if (Array.isArray(obj)) {
        for (const item of obj) {
            const f = findFirstContinuation(item);
            if (f)
                return f;
        }
    }
    else {
        for (const val of Object.values(obj)) {
            if (val && typeof val === 'object') {
                const f = findFirstContinuation(val);
                if (f)
                    return f;
            }
        }
    }
    return null;
}
export async function innertubeSearch(query, continuation, category = 'search', params) {
    const data = continuation
        ? await postInnertube('www', 'search', { continuation })
        : await postInnertube('www', 'search', params ? { query, params } : { query });
    const items = [];
    const seen = new Set();
    extractVideosDeep(data, items, seen, category);
    return { items, continuation: findFirstContinuation(data) };
}
export async function innertubeLiveFeed() {
    // sp=EgJAAQ%3D%3D filters YouTube search strictly to active LIVE streams
    const queries = ['live stream gaming news', 'lofi live radio music', 'live thailand news cam'];
    const settled = await Promise.allSettled(queries.map((q) => innertubeSearch(q, undefined, 'live', 'EgJAAQ%3D%3D')));
    const items = [];
    const seen = new Set();
    for (const r of settled) {
        if (r.status === 'fulfilled') {
            for (const v of r.value.items) {
                if (!seen.has(v.id)) {
                    seen.add(v.id);
                    items.push({ ...v, isLive: true, durationText: v.durationText || 'LIVE' });
                }
            }
        }
    }
    return items;
}
export async function innertubeShortsFeed() {
    const queries = ['#shorts trending 2026', 'music #shorts', 'tech gaming #shorts'];
    const settled = await Promise.allSettled(queries.map((q) => innertubeSearch(q, undefined, 'shorts')));
    const shorts = [];
    const seen = new Set();
    for (const r of settled) {
        if (r.status === 'fulfilled') {
            for (const v of r.value.items) {
                if (!seen.has(v.id)) {
                    seen.add(v.id);
                    shorts.push({ ...v, isShort: true });
                }
            }
        }
    }
    return shorts.slice(0, 45);
}
/**
 * Fetches rich channel videos, shorts, live streams, banner & avatar via Innertube browse!
 */
export async function innertubeChannelFast(channelRef) {
    let browseId = channelRef;
    if (channelRef.startsWith('@') || channelRef.startsWith('http')) {
        const urlStr = channelRef.startsWith('http') ? channelRef : `https://www.youtube.com/${channelRef}`;
        const res = await postInnertube('www', 'navigation/resolve_url', { url: urlStr }).catch(() => null);
        browseId = res?.endpoint?.browseEndpoint?.browseId || '';
        if (!browseId)
            return null;
    }
    // Videos: EgZ2aWRlb3PyBgQKAjoA | Shorts: EgZzaG9ydHPyBgUKA5oBAA%3D%3D | Live: EgdzdHJlYW1z8gYECgJ6AA%3D%3D
    const [vidRes, shortRes, liveRes] = await Promise.allSettled([
        postInnertube('www', 'browse', { browseId, params: 'EgZ2aWRlb3PyBgQKAjoA' }),
        postInnertube('www', 'browse', { browseId, params: 'EgZzaG9ydHPyBgUKA5oBAA%3D%3D' }),
        postInnertube('www', 'browse', { browseId, params: 'EgdzdHJlYW1z8gYECgJ6AA%3D%3D' }),
    ]);
    if (vidRes.status !== 'fulfilled')
        return null;
    const vData = vidRes.value;
    const pvm = vData?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;
    const c4 = vData?.header?.c4TabbedHeaderRenderer;
    const chName = String(vData?.metadata?.channelMetadataRenderer?.title || pvm?.title?.dynamicTextViewModel?.text?.content || c4?.title || channelRef);
    const chDesc = String(vData?.metadata?.channelMetadataRenderer?.description || '');
    const avatarSources = pvm?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources ||
        vData?.metadata?.channelMetadataRenderer?.avatar?.thumbnails ||
        c4?.avatar?.thumbnails ||
        [];
    const avatar = avatarSources[avatarSources.length - 1]?.url || '';
    const bannerSources = pvm?.banner?.imageBannerViewModel?.image?.sources ||
        c4?.banner?.thumbnails ||
        c4?.tvBanner?.thumbnails ||
        [];
    const banner = bannerSources[bannerSources.length - 1]?.url || '';
    const metaRows = pvm?.metadata?.contentMetadataViewModel?.metadataRows || [];
    const subText = c4?.subscriberCountText?.simpleText ||
        metaRows.flatMap((r) => r.metadataParts || []).find((p) => String(p?.text?.content || '').includes('subscriber'))?.text?.content ||
        '';
    const videos = [];
    const seenV = new Set();
    extractVideosDeep(vData, videos, seenV, 'channel');
    // Auto-pull up to 5 extra pages (~150+ videos) so channel catalog is complete!
    let vCont = findFirstContinuation(vData);
    for (let i = 0; i < 5 && vCont; i++) {
        const pageData = await postInnertube('www', 'browse', { continuation: vCont }).catch(() => null);
        if (!pageData)
            break;
        extractVideosDeep(pageData, videos, seenV, 'channel');
        vCont = findFirstContinuation(pageData);
    }
    const shorts = [];
    const seenS = new Set();
    if (shortRes.status === 'fulfilled') {
        extractVideosDeep(shortRes.value, shorts, seenS, 'shorts');
        let sCont = findFirstContinuation(shortRes.value);
        for (let i = 0; i < 2 && sCont; i++) {
            const pageData = await postInnertube('www', 'browse', { continuation: sCont }).catch(() => null);
            if (!pageData)
                break;
            extractVideosDeep(pageData, shorts, seenS, 'shorts');
            sCont = findFirstContinuation(pageData);
        }
    }
    const live = [];
    const seenL = new Set();
    if (liveRes.status === 'fulfilled') {
        extractVideosDeep(liveRes.value, live, seenL, 'live');
    }
    return {
        id: browseId,
        name: chName,
        handle: channelRef.startsWith('@') ? channelRef : '',
        description: chDesc,
        avatar,
        banner,
        subscriberCount: parseCompactViews(subText),
        videos: videos.map((v) => ({ ...v, channelId: browseId, channelName: chName })),
        shorts: shorts.map((s) => ({ ...s, isShort: true, channelId: browseId, channelName: chName })),
        live: live.map((l) => ({ ...l, channelId: browseId, channelName: chName })),
    };
}
export async function innertubePersonalizedHome(page = 0) {
    const authHeaders = buildInnertubeAuthHeaders();
    const acctKey = getActiveAccountKey();
    const blockedChannels = new Set(db
        .prepare(`SELECT label FROM user_affinity WHERE account_key = ? AND kind = 'blocked_channel'`)
        .all(acctKey).map((r) => r.label.toLowerCase()));
    const hiddenVideos = new Set(db
        .prepare(`SELECT label FROM user_affinity WHERE account_key = ? AND kind = 'hidden_video'`)
        .all(acctKey).map((r) => r.label));
    const watchedIds = new Set(db
        .prepare(`SELECT video_id FROM watch_history WHERE account_key = ? ORDER BY watched_at DESC LIMIT 60`)
        .all(acctKey).map((r) => r.video_id));
    // Signal 0: Direct Official YouTube Home (FEwhat_to_watch) when YouTube cookies exist
    if (authHeaders.Cookie) {
        try {
            let browse = await postInnertube('www', 'browse', { browseId: 'FEwhat_to_watch' });
            for (let p = 0; p < page; p++) {
                const token = findFirstContinuation(browse);
                if (!token)
                    break;
                browse = await postInnertube('www', 'browse', { continuation: token });
            }
            const items = [];
            const seen = new Set();
            extractVideosDeep(browse, items, seen, 'all');
            if (page === 0) {
                const cont = findFirstContinuation(browse);
                if (cont) {
                    const page2 = await postInnertube('www', 'browse', { continuation: cont }).catch(() => null);
                    if (page2)
                        extractVideosDeep(page2, items, seen, 'all');
                }
            }
            const filtered = items.filter((v) => !hiddenVideos.has(v.id) && !blockedChannels.has(v.channelName.toLowerCase()));
            if (filtered.length >= 10) {
                return { items: filtered, source: 'youtube_account', affinityTopics: ['Official YouTube Feed'] };
            }
        }
        catch {
            // fall through to multi-signal engine
        }
    }
    // Read account signals
    const affinityRows = db
        .prepare(`SELECT kind, label, score FROM user_affinity WHERE account_key = ? AND kind IN ('topic', 'channel') AND score > 0 ORDER BY score DESC, updated_at DESC LIMIT 6`)
        .all(acctKey);
    const recentSearches = db
        .prepare(`SELECT query FROM search_history WHERE account_key = ? ORDER BY searched_at DESC LIMIT 3`)
        .all(acctKey).map((r) => r.query);
    const recentWatches = db
        .prepare(`SELECT video_id, title, channel_name FROM watch_history WHERE account_key = ? ORDER BY watched_at DESC LIMIT 6`)
        .all(acctKey);
    const likedVideos = db
        .prepare(`SELECT video_id, title, channel_name FROM likes WHERE account_key = ? AND status = 'like' ORDER BY updated_at DESC LIMIT 6`)
        .all(acctKey);
    const subChannels = db
        .prepare(`SELECT channel_id, channel_name, channel_handle FROM subscriptions WHERE account_key = ? ORDER BY subscribed_at DESC LIMIT 12`)
        .all(acctKey);
    const subNamesLower = new Set(subChannels.map((s) => s.channel_name.toLowerCase()));
    const learnedCandidates = Array.from(new Set([
        ...affinityRows.map((a) => a.label),
        ...recentSearches,
        ...subChannels.slice(0, 3).map((s) => s.channel_name),
    ]));
    // Pick seeds for parallel fetch:
    // 1) Collaborative watch/like seeds (YouTube Up-Next graph!)
    const graphSeeds = Array.from(new Set([...recentWatches.map((w) => w.video_id), ...likedVideos.map((l) => l.video_id)])).filter((id) => /^[\w-]{11}$/.test(id));
    const pickedGraphSeed = graphSeeds.length > 0 ? graphSeeds[page % graphSeeds.length] : null;
    const pickedGraphSeed2 = graphSeeds.length > 1 ? graphSeeds[(page + 1) % graphSeeds.length] : null;
    // 2) Subscribed channel search/uploads seed
    const pickedSub = subChannels.length > 0 ? subChannels[page % subChannels.length] : null;
    // 3) Topic / search seed
    const topicCandidates = Array.from(new Set([...recentSearches, ...affinityRows.map((a) => a.label)]));
    const pickedTopic = topicCandidates.length > 0 ? topicCandidates[page % topicCandidates.length] : null;
    // 4) Real YouTube Trending Browse + Diverse Discovery Pool
    const discoveryPools = [
        ['trending music video 2026', 'thai variety entertainment 2026', 'gaming showcase 4k'],
        ['tech review documentary 2026', 'lofi chill beats mix', 'science cosmos documentary 4k'],
        ['esports tournament highlights', 'live concert acoustic session', 'podcast deep dive interview'],
    ];
    const accountSeed = acctKey.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    const pool = discoveryPools[(page + accountSeed) % discoveryPools.length];
    const tasks = [];
    if (pickedGraphSeed) {
        tasks.push(innertubeNext(pickedGraphSeed, false)
            .then((r) => ({ items: r.related, baseWeight: 32 }))
            .catch(() => ({ items: [], baseWeight: 32 })));
    }
    if (pickedGraphSeed2) {
        tasks.push(innertubeNext(pickedGraphSeed2, false)
            .then((r) => ({ items: r.related, baseWeight: 26 }))
            .catch(() => ({ items: [], baseWeight: 26 })));
    }
    if (pickedSub) {
        tasks.push(innertubeSearch(`${pickedSub.channel_name} latest`, undefined, 'all')
            .then((r) => ({ items: r.items.slice(0, 10), baseWeight: 28 }))
            .catch(() => ({ items: [], baseWeight: 28 })));
    }
    if (pickedTopic) {
        tasks.push(innertubeSearch(pickedTopic, undefined, 'all')
            .then((r) => ({ items: r.items.slice(0, 14), baseWeight: 22 }))
            .catch(() => ({ items: [], baseWeight: 22 })));
    }
    // Real YouTube Trending Browse (FEtrending) on page 0, or Explore search on deeper pages
    if (page === 0) {
        tasks.push(postInnertube('www', 'browse', { browseId: 'FEtrending' })
            .then((data) => {
            const out = [];
            extractVideosDeep(data, out, new Set(), 'all');
            return { items: out.slice(0, 24), baseWeight: 18 };
        })
            .catch(() => ({ items: [], baseWeight: 18 })));
    }
    for (const q of pool.slice(0, 3)) {
        tasks.push(innertubeSearch(page > 0 ? `${q} latest` : q, undefined, 'all')
            .then((r) => ({ items: r.items.slice(0, 14), baseWeight: 12 }))
            .catch(() => ({ items: [], baseWeight: 12 })));
    }
    const resolvedBuckets = await Promise.all(tasks);
    const candidateMap = new Map();
    for (const bucket of resolvedBuckets) {
        bucket.items.forEach((v, idx) => {
            if (!v?.id || hiddenVideos.has(v.id))
                return;
            const chLower = v.channelName.toLowerCase();
            if (blockedChannels.has(chLower))
                return;
            let score = bucket.baseWeight - idx * 0.45;
            if (subNamesLower.has(chLower))
                score += 24;
            if (affinityRows.some((a) => chLower.includes(a.label.toLowerCase()) || v.title.toLowerCase().includes(a.label.toLowerCase()))) {
                score += 12;
            }
            if (v.viewCount && v.viewCount > 0) {
                score += Math.min(10, Math.log10(v.viewCount + 10) * 1.4);
            }
            if (watchedIds.has(v.id)) {
                score -= 22; // Prefer unwatched fresh recommendations on top
            }
            const existing = candidateMap.get(v.id);
            if (!existing || score > existing.score) {
                candidateMap.set(v.id, { video: v, score });
            }
        });
    }
    // Rank candidates while enforcing strict channel diversity (max 2 videos per channel)
    const sorted = [...candidateMap.values()].sort((a, b) => b.score - a.score);
    const finalFeed = [];
    const channelCounts = new Map();
    for (const entry of sorted) {
        const chKey = entry.video.channelName.toLowerCase();
        const count = channelCounts.get(chKey) || 0;
        if (count >= 2)
            continue;
        channelCounts.set(chKey, count + 1);
        finalFeed.push(entry.video);
        if (finalFeed.length >= 52)
            break;
    }
    return {
        items: finalFeed,
        source: 'learned_affinity',
        affinityTopics: learnedCandidates.slice(0, 4),
    };
}
/**
 * Syncs Official YouTube Watch History & Subscriptions when YouTube cookies are connected!
 */
export async function innertubeSyncOfficialYouTube() {
    const authHeaders = buildInnertubeAuthHeaders();
    if (!authHeaders.Cookie)
        return { historyCount: 0, subsCount: 0 };
    let historyCount = 0;
    let subsCount = 0;
    const nowIso = new Date().toISOString();
    const accountKey = getActiveAccountKey();
    const [histRes, subsRes] = await Promise.allSettled([
        postInnertube('www', 'browse', { browseId: 'FEhistory' }),
        postInnertube('www', 'browse', { browseId: 'FEsubscriptions' }),
    ]);
    if (histRes.status === 'fulfilled') {
        const items = [];
        extractVideosDeep(histRes.value, items, new Set(), 'history');
        const stmt = db.prepare(`
      INSERT INTO watch_history (account_key, video_id, title, channel_id, channel_name, thumbnail, duration, progress_seconds, is_short, watched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      ON CONFLICT(account_key, video_id) DO UPDATE SET title = excluded.title, watched_at = excluded.watched_at
    `);
        for (const v of items.slice(0, 80)) {
            stmt.run(accountKey, v.id, v.title, v.channelId, v.channelName, v.thumbnail, v.duration, v.isShort ? 1 : 0, nowIso);
            historyCount++;
        }
    }
    if (subsRes.status === 'fulfilled') {
        const items = [];
        extractVideosDeep(subsRes.value, items, new Set(), 'subscriptions');
        const stmt = db.prepare(`
      INSERT OR IGNORE INTO subscriptions (account_key, channel_id, channel_name, channel_handle, channel_avatar, subscriber_count, notify, subscribed_at)
      VALUES (?, ?, ?, ?, ?, 0, 1, ?)
    `);
        for (const v of items) {
            if (v.channelId !== 'unknown' && v.channelName !== 'Creator') {
                stmt.run(accountKey, v.channelId, v.channelName, v.channelHandle || '', v.channelAvatar || '', nowIso);
                subsCount++;
            }
        }
    }
    return { historyCount, subsCount };
}
export async function innertubeMusicHome() {
    const data = await postInnertube('music', 'browse', { browseId: 'FEmusic_home' });
    const rawSections = data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
    const shelves = [];
    const allItems = [];
    const seen = new Set();
    for (const sec of rawSections) {
        const shelf = sec?.musicCarouselShelfRenderer;
        if (!shelf)
            continue;
        const title = shelf.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs?.map((r) => r.text).join('') ||
            'Music picks';
        const shelfItems = [];
        for (const c of shelf.contents || []) {
            const mli = c?.musicResponsiveListItemRenderer;
            const mtr = c?.musicTwoRowItemRenderer;
            if (mli) {
                const videoId = mli.playlistItemData?.videoId ||
                    mli.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
                if (!videoId)
                    continue;
                const flexCols = mli.flexColumns || [];
                const songTitle = flexCols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((r) => r.text).join('') || 'Track';
                const artistText = flexCols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text || 'Artist';
                const thumbs = mli.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
                const thumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
                const item = {
                    id: String(videoId),
                    title: songTitle,
                    channelId: 'music',
                    channelName: artistText,
                    thumbnail: thumb,
                    duration: 0,
                    durationText: 'Music',
                    category: 'music',
                };
                shelfItems.push(item);
                if (!seen.has(item.id)) {
                    seen.add(item.id);
                    allItems.push(item);
                }
            }
            else if (mtr) {
                const videoId = mtr.navigationEndpoint?.watchEndpoint?.videoId;
                if (!videoId)
                    continue;
                const songTitle = mtr.title?.runs?.map((r) => r.text).join('') || 'Track';
                const artistText = mtr.subtitle?.runs?.map((r) => r.text).join('') || 'Artist';
                const thumbs = mtr.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
                const thumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
                const item = {
                    id: String(videoId),
                    title: songTitle,
                    channelId: 'music',
                    channelName: artistText,
                    thumbnail: thumb,
                    duration: 0,
                    durationText: 'Music',
                    category: 'music',
                };
                shelfItems.push(item);
                if (!seen.has(item.id)) {
                    seen.add(item.id);
                    allItems.push(item);
                }
            }
        }
        if (shelfItems.length > 0)
            shelves.push({ title, items: shelfItems });
    }
    return { shelves, items: allItems };
}
export async function innertubeNext(videoId, isMusic = false) {
    const [webRes, musicMixRes] = await Promise.allSettled([
        postInnertube('www', 'next', { videoId }),
        isMusic
            ? postInnertube('music', 'next', { videoId, playlistId: `RDAMVM${videoId}`, isAudioOnly: true })
            : Promise.resolve(null),
    ]);
    const related = [];
    const seen = new Set([videoId]);
    let commentsToken = null;
    if (musicMixRes.status === 'fulfilled' && musicMixRes.value) {
        const queueItems = musicMixRes.value?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents || [];
        for (const q of queueItems) {
            const pvr = q?.playlistPanelVideoRenderer;
            if (!pvr?.videoId || seen.has(pvr.videoId))
                continue;
            seen.add(pvr.videoId);
            const thumbs = pvr.thumbnail?.thumbnails || [];
            const durText = pvr.lengthText?.simpleText || '';
            related.push({
                id: String(pvr.videoId),
                title: pvr.title?.runs?.map((r) => r.text).join('') || 'Track',
                channelId: 'music',
                channelName: pvr.shortBylineText?.runs?.[0]?.text || 'Artist',
                thumbnail: thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${pvr.videoId}/hqdefault.jpg`,
                duration: parseDurationTextToSec(durText),
                durationText: durText,
                category: 'music',
            });
        }
    }
    if (webRes.status === 'fulfilled' && webRes.value) {
        const data = webRes.value;
        const sec = data?.contents?.twoColumnWatchNextResults?.secondaryResults?.secondaryResults?.results || [];
        extractVideosDeep(sec, related, seen, 'related');
        const pri = data?.contents?.twoColumnWatchNextResults?.results?.results?.contents || [];
        const commentSec = pri.find((x) => x.itemSectionRenderer?.sectionIdentifier === 'comment-item-section' ||
            x.itemSectionRenderer?.contents?.[0]?.continuationItemRenderer);
        commentsToken =
            commentSec?.itemSectionRenderer?.contents?.[0]?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token ||
                null;
    }
    return { related: related.slice(0, 40), commentsToken };
}
export async function innertubeComments(videoId, cursor, sort = 'top') {
    let token = cursor || null;
    if (!token) {
        const nextData = await postInnertube('www', 'next', { videoId });
        const pri = nextData?.contents?.twoColumnWatchNextResults?.results?.results?.contents || [];
        for (const item of pri) {
            const cont = item?.itemSectionRenderer?.contents?.[0]?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
            if (cont) {
                token = cont;
                break;
            }
        }
        if (sort === 'newest') {
            const sortMenus = nextData?.contents?.twoColumnWatchNextResults?.results?.results?.contents
                ?.find((x) => x.itemSectionRenderer)
                ?.itemSectionRenderer?.header?.commentsHeaderRenderer?.sortMenu?.sortFilterSubMenuRenderer?.subMenuItems;
            const newestToken = sortMenus?.[1]?.serviceEndpoint?.continuationCommand?.token;
            if (newestToken)
                token = newestToken;
        }
    }
    if (!token)
        return { comments: [], nextCursor: null };
    const allComments = [];
    const seenIds = new Set();
    let nextCursor = token;
    // On initial fetch (no cursor), auto-fetch up to 2 pages (~40+ comments) immediately!
    const pagesToFetch = cursor ? 1 : 2;
    for (let p = 0; p < pagesToFetch && nextCursor; p++) {
        const cm = await postInnertube('www', 'next', { continuation: nextCursor });
        const muts = cm?.frameworkUpdates?.entityBatchUpdate?.mutations || [];
        for (const m of muts) {
            const c = m?.payload?.commentEntityPayload;
            if (!c?.properties?.commentId || seenIds.has(c.properties.commentId))
                continue;
            const text = String(c.properties?.content?.content || '').trim();
            if (!text)
                continue;
            seenIds.add(c.properties.commentId);
            allComments.push({
                id: String(c.properties.commentId),
                author: String(c.author?.displayName || '@viewer'),
                authorThumbnail: String(c.author?.avatarThumbnailUrl || ''),
                text,
                likes: parseCompactViews(String(c.toolbar?.likeCountNotliked || '0')),
                timeText: String(c.properties?.publishedTime || ''),
                isOwner: Boolean(c.author?.isCreator),
                isHearted: Boolean(c.toolbar?.heartActiveTooltip),
                replyCount: Number(c.toolbar?.replyCount || 0),
            });
        }
        let foundNext = null;
        const endpoints = cm?.onResponseReceivedEndpoints || [];
        for (const ep of endpoints) {
            const items = ep?.reloadContinuationItemsCommand?.continuationItems ||
                ep?.appendContinuationItemsAction?.continuationItems ||
                [];
            for (const it of items) {
                const t = it?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
                if (t)
                    foundNext = String(t);
            }
        }
        nextCursor = foundNext;
    }
    return { comments: allComments, nextCursor };
}
