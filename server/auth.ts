import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { db, ensureAccountSession, ensureAccountWatchLater, extractKeywordsFromTitle, getActiveAccountKey, getCurrentAccountSessionId, getSessionCookiesFile, recordAffinity } from './db.js';
import { YTDLP_BIN } from './ytdlp.js';

export interface AccountSession {
  mode: 'guest' | 'local_account' | 'google_oauth' | 'youtube_cookies';
  name: string;
  handle: string;
  email: string;
  avatar: string;
  googleClientId: string;
  envGoogleConfigured?: boolean;
  oauthToken: string;
  hasCookies: boolean;
  syncedAt: string;
}

export function getAccountRow(): any {
  const sessionId = getCurrentAccountSessionId();
  ensureAccountSession(sessionId);
  return db.prepare(`SELECT * FROM account_session WHERE session_key = ?`).get(sessionId);
}

export function initAccountFromEnv() {
  const envCookieFile = process.env.YOUTUBE_COOKIES_FILE?.trim();
  const envCookieRaw = process.env.YOUTUBE_COOKIES?.trim();
  if (envCookieFile && fs.existsSync(envCookieFile)) {
    try {
      saveYouTubeCookies(fs.readFileSync(envCookieFile, 'utf8'));
    } catch {}
  } else if (envCookieRaw) {
    try {
      saveYouTubeCookies(envCookieRaw);
    } catch {}
  }
}

export function getGoogleEnvConfig() {
  return {
    clientId: process.env.GOOGLE_CLIENT_ID?.trim() || getAccountRow()?.google_client_id || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || '',
  };
}

export function getPublicAccount(): AccountSession {
  const row = getAccountRow();
  const mode = (row?.mode || 'guest') as AccountSession['mode'];
  const name = row?.name || 'Guest';
  const envCfg = getGoogleEnvConfig();
  return {
    mode,
    name,
    handle: row?.handle || `@${name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'guest'}`,
    email: row?.email || '',
    avatar: row?.avatar || '',
    googleClientId: envCfg.clientId,
    envGoogleConfigured: Boolean(envCfg.clientId && envCfg.clientSecret),
    oauthToken: row?.oauth_token ? 'connected' : '',
    hasCookies: Boolean(row?.cookie_header && fs.existsSync(getSessionCookiesFile())),
    syncedAt: row?.synced_at || '',
  };
}

function hashPassword(password: string, salt?: string): string {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, s, 64).toString('hex');
  return `${s}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(':');
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

export function registerLocalUser(email: string, password: string, name?: string): AccountSession {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail.includes('@')) throw new Error('Please enter a valid email address');
  if (password.length < 4) throw new Error('Password must be at least 4 characters');

  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(cleanEmail);
  if (existing) throw new Error('An account with this email already exists. Please sign in.');

  const displayName = (name || cleanEmail.split('@')[0]).trim();
  const handle = `@${displayName.toLowerCase().replace(/[^a-z0-9_]/g, '') || 'user'}`;
  const id = `usr_${Date.now()}`;
  const nowIso = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, handle, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, cleanEmail, hashPassword(password), displayName, handle, nowIso);

  db.prepare(`
    UPDATE account_session
    SET mode = 'local_account', name = ?, handle = ?, email = ?, synced_at = ?
    WHERE session_key = ?
  `).run(displayName, handle, cleanEmail, nowIso, getCurrentAccountSessionId());

  return getPublicAccount();
}

export function loginLocalUser(email: string, password: string): AccountSession {
  const cleanEmail = email.trim().toLowerCase();
  const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(cleanEmail) as any;
  if (!user) throw new Error('No account found with this email');
  if (!verifyPassword(password, user.password_hash)) throw new Error('Incorrect password');

  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE account_session
    SET mode = CASE WHEN cookie_header != '' THEN 'youtube_cookies' ELSE 'local_account' END,
        name = ?,
        handle = ?,
        email = ?,
        synced_at = ?
    WHERE session_key = ?
  `).run(user.name, user.handle, user.email, nowIso, getCurrentAccountSessionId());

  return getPublicAccount();
}

export function updateAccountProfile(updates: { email?: string; password?: string; name?: string }): AccountSession {
  const row = getAccountRow();
  const nextName = updates.name?.trim() || row?.name || 'User';
  const nextEmail = updates.email?.trim().toLowerCase() || row?.email || '';
  if (updates.password && updates.password.length >= 4 && nextEmail) {
    const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(nextEmail);
    if (existing) {
      db.prepare(`UPDATE users SET password_hash = ?, name = ? WHERE email = ?`).run(
        hashPassword(updates.password),
        nextName,
        nextEmail
      );
    } else {
      db.prepare(`INSERT INTO users (id, email, password_hash, name, handle, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
        `usr_${Date.now()}`,
        nextEmail,
        hashPassword(updates.password),
        nextName,
        row?.handle || `@${nextName.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
        new Date().toISOString()
      );
    }
  }
  db.prepare(`UPDATE account_session SET name = ?, email = ? WHERE session_key = ?`).run(
    nextName,
    nextEmail,
    getCurrentAccountSessionId()
  );
  return getPublicAccount();
}

/**
 * Attempts 1-click browser cookie extraction via yt-dlp --cookies-from-browser
 */
export function tryExtractBrowserCookies(browser: 'firefox' | 'chrome' | 'edge'): Promise<{ ok: boolean; message: string }> {
  const cookiesFile = getSessionCookiesFile();
  return new Promise((resolve) => {
    const proc = spawn(
      YTDLP_BIN,
      [
        '--cookies-from-browser',
        browser,
        '--cookies',
        cookiesFile,
        '--skip-download',
        '--no-warnings',
        '--print',
        'id',
        'https://www.youtube.com/watch?v=jfKfPfyJRdk',
      ],
      { windowsHide: true }
    );

    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGTERM');
      resolve({ ok: false, message: `Timed out reading ${browser} cookies.` });
    }, 15000);

    proc.stderr.on('data', (c) => {
      stderr += c.toString('utf8');
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && fs.existsSync(cookiesFile)) {
        const netscape = fs.readFileSync(cookiesFile, 'utf8');
        const { hasSapisid } = saveYouTubeCookies(netscape);
        resolve({
          ok: true,
          message: hasSapisid
            ? `Connected directly to your ${browser} YouTube account!`
            : `Imported ${browser} cookies, but you aren't signed into YouTube in ${browser}.`,
        });
      } else {
        resolve({
          ok: false,
          message: stderr.includes('Could not copy')
            ? `${browser} is locking its cookie database while open. Close ${browser} briefly and retry, or upload cookies.txt.`
            : stderr.slice(0, 220) || `Could not read cookies from ${browser}.`,
        });
      }
    });
  });
}

export function saveYouTubeCookies(input: string): { cookieHeader: string; hasSapisid: boolean } {
  const trimmed = input.trim();
  const pairs: { name: string; value: string; domain: string }[] = [];

  if (trimmed.includes('\t') && (trimmed.includes('.youtube.com') || trimmed.includes('.google.com') || trimmed.startsWith('#'))) {
    for (const line of trimmed.split(/\r?\n/)) {
      if (!line.trim() || line.startsWith('#')) continue;
      const cols = line.split('\t');
      if (cols.length >= 7) {
        pairs.push({ domain: cols[0], name: cols[5], value: cols[6] });
      }
    }
  } else {
    for (const part of trimmed.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const name = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (name && value) pairs.push({ domain: '.youtube.com', name, value });
      }
    }
  }

  if (pairs.length === 0) {
    throw new Error('Could not parse any valid cookies.');
  }

  const cookieHeader = pairs.map((p) => `${p.name}=${p.value}`).join('; ');
  const netscapeLines = [
    '# Netscape HTTP Cookie File',
    '# Generated by VeloTube Account Sync',
    ...pairs.map((p) => `${p.domain}\tTRUE\t/\tTRUE\t2147483647\t${p.name}\t${p.value}`),
  ];
  fs.writeFileSync(getSessionCookiesFile(), netscapeLines.join('\n'), 'utf8');

  const hasSapisid = pairs.some((p) => p.name === 'SAPISID' || p.name === '__Secure-3PAPISID');
  db.prepare(`
    UPDATE account_session
    SET mode = 'youtube_cookies', cookie_header = ?, synced_at = ?
    WHERE session_key = ?
  `).run(cookieHeader, new Date().toISOString(), getCurrentAccountSessionId());

  return { cookieHeader, hasSapisid };
}

export function buildInnertubeAuthHeaders(): Record<string, string> {
  const row = getAccountRow();
  const cookieHeader: string = row?.cookie_header || '';
  if (!cookieHeader) return {};

  const sapisidMatch =
    cookieHeader.match(/(?:^|;\s*)SAPISID=([^;]+)/) ||
    cookieHeader.match(/(?:^|;\s*)__Secure-3PAPISID=([^;]+)/);

  const headers: Record<string, string> = {
    Cookie: cookieHeader,
    Origin: 'https://www.youtube.com',
    Referer: 'https://www.youtube.com/',
  };

  if (sapisidMatch?.[1]) {
    const ts = Math.floor(Date.now() / 1000);
    const sapisid = sapisidMatch[1];
    const hash = crypto
      .createHash('sha1')
      .update(`${ts} ${sapisid} https://www.youtube.com`)
      .digest('hex');
    headers.Authorization = `SAPISIDHASH ${ts}_${hash}`;
  }
  return headers;
}

export function saveGoogleOAuthSession(payload: {
  name: string;
  email: string;
  avatar: string;
  accessToken: string;
  refreshToken?: string;
  clientId?: string;
}) {
  const handle = `@${(payload.name || 'google').toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  db.prepare(`
    UPDATE account_session
    SET mode = 'google_oauth',
        name = ?,
        handle = ?,
        email = ?,
        avatar = ?,
        oauth_token = ?,
        refresh_token = COALESCE(NULLIF(?, ''), refresh_token),
        google_client_id = COALESCE(NULLIF(?, ''), google_client_id),
        synced_at = ?
      WHERE session_key = ?
  `).run(
    payload.name || 'Google User',
    handle,
    payload.email || '',
    payload.avatar || '',
    payload.accessToken,
    payload.refreshToken || '',
    payload.clientId || '',
    new Date().toISOString(),
    getCurrentAccountSessionId()
  );
}

export function saveGoogleClientId(clientId: string) {
  db.prepare(`UPDATE account_session SET google_client_id = ? WHERE session_key = ?`).run(
    clientId.trim(),
    getCurrentAccountSessionId()
  );
}

export function logoutAccount() {
  const cookiesFile = getSessionCookiesFile();
  if (fs.existsSync(cookiesFile)) {
    fs.unlinkSync(cookiesFile);
  }
  db.prepare(`
    UPDATE account_session
    SET mode = 'guest', name = 'Guest', handle = '@guest', email = '', avatar = '', oauth_token = '', refresh_token = '', cookie_header = '', synced_at = ''
    WHERE session_key = ?
  `).run(getCurrentAccountSessionId());
}

export async function getValidGoogleAccessToken(): Promise<string> {
  const row = getAccountRow();
  if (!row?.oauth_token) throw new Error('Google account is not connected.');
  if (!row.refresh_token) return row.oauth_token;

  const { clientId, clientSecret } = getGoogleEnvConfig();
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: row.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  const tokenData = (await tokenRes.json()) as { access_token?: string; refresh_token?: string };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error('Google session expired. Sign in with Google again.');
  }

  db.prepare(`UPDATE account_session SET oauth_token = ?, refresh_token = COALESCE(NULLIF(?, ''), refresh_token) WHERE session_key = ?`)
    .run(tokenData.access_token, tokenData.refresh_token || '', getCurrentAccountSessionId());
  return tokenData.access_token;
}

export async function syncWithGoogleOAuthToken(accessToken: string): Promise<{
  importedSubs: number;
  importedPlaylists: number;
  importedLikes: number;
}> {
  let importedSubs = 0;
  let importedPlaylists = 0;
  let importedLikes = 0;
  const nowIso = new Date().toISOString();
  const accountKey = getActiveAccountKey();
  ensureAccountWatchLater(accountKey);

  // 0. Grab user's YouTube channel metadata & likes playlist ID
  let likesPlaylistId = 'LL';
  try {
    const chRes = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&mine=true',
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (chRes.ok) {
      const chData = (await chRes.json()) as any;
      const ch = chData.items?.[0];
      if (ch) {
        likesPlaylistId = ch.contentDetails?.relatedPlaylists?.likes || 'LL';
        const customUrl = ch.snippet?.customUrl || '';
        const chAvatar = ch.snippet?.thumbnails?.medium?.url || ch.snippet?.thumbnails?.default?.url || '';
        if (customUrl || chAvatar) {
          db.prepare(`
            UPDATE account_session
            SET handle = CASE WHEN ? != '' THEN ? ELSE handle END,
                avatar = CASE WHEN avatar = '' AND ? != '' THEN ? ELSE avatar END
            WHERE session_key = ?
          `).run(customUrl, customUrl, chAvatar, chAvatar, getCurrentAccountSessionId());
        }
      }
    }
  } catch {
    // ignore channel lookup failures
  }

  // 1. Paginated Subscriptions (up to 150 channels)
  const subStmt = db.prepare(`
    INSERT INTO subscriptions (account_key, channel_id, channel_name, channel_handle, channel_avatar, subscriber_count, notify, subscribed_at)
    VALUES (?, ?, ?, '', ?, 0, 1, ?)
    ON CONFLICT(account_key, channel_id) DO UPDATE SET
      channel_name = excluded.channel_name,
      channel_avatar = CASE WHEN excluded.channel_avatar != '' THEN excluded.channel_avatar ELSE subscriptions.channel_avatar END
  `);

  let nextSubPage = '';
  for (let p = 0; p < 3; p++) {
    const subUrl =
      'https://www.googleapis.com/youtube/v3/subscriptions?part=snippet&mine=true&maxResults=50' +
      (nextSubPage ? `&pageToken=${encodeURIComponent(nextSubPage)}` : '');
    const subsRes = await fetch(subUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!subsRes.ok) break;
    const subsData = (await subsRes.json()) as any;
    for (const item of subsData.items || []) {
      const sn = item.snippet;
      const chId = sn?.resourceId?.channelId;
      if (chId) {
        const chName = sn.title || 'Creator';
        subStmt.run(accountKey, chId, chName, sn.thumbnails?.default?.url || '', nowIso);
        recordAffinity('channel', chName.toLowerCase(), chName, 3);
        importedSubs++;
      }
    }
    if (!subsData.nextPageToken) break;
    nextSubPage = subsData.nextPageToken;
  }

  // 2. Playlists + playlist items
  const plRes = await fetch(
    'https://www.googleapis.com/youtube/v3/playlists?part=snippet&mine=true&maxResults=25',
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (plRes.ok) {
    const plData = (await plRes.json()) as any;
    const plStmt = db.prepare(`
      INSERT INTO playlists (id, name, description, is_system, created_at, account_key)
      VALUES (?, ?, ?, 0, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, account_key = excluded.account_key
    `);
    const itemStmt = db.prepare(`
      INSERT OR IGNORE INTO playlist_items (playlist_id, video_id, title, channel_id, channel_name, thumbnail, duration, position, added_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
    `);
    for (const pl of plData.items || []) {
      if (!pl.id || !pl.snippet?.title) continue;
      const localPlId = `yt_${accountKey}_${pl.id}`;
      plStmt.run(localPlId, pl.snippet.title, pl.snippet.description || '', nowIso, accountKey);
      importedPlaylists++;

      try {
        const itemsRes = await fetch(
          `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${encodeURIComponent(pl.id)}&maxResults=25`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (itemsRes.ok) {
          const itemsData = (await itemsRes.json()) as any;
          let pos = 1;
          for (const it of itemsData.items || []) {
            const sn = it.snippet;
            const vidId = sn?.resourceId?.videoId;
            if (!vidId || !sn?.title) continue;
            itemStmt.run(
              localPlId,
              vidId,
              sn.title,
              sn.videoOwnerChannelId || 'unknown',
              sn.videoOwnerChannelTitle || 'Creator',
              sn.thumbnails?.high?.url || sn.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${vidId}/hqdefault.jpg`,
              pos++,
              nowIso
            );
            for (const kw of extractKeywordsFromTitle(sn.title)) {
              recordAffinity('topic', kw, kw, 1);
            }
          }
        }
      } catch {
        // ignore single playlist item error
      }
    }
  }

  // 3. Liked Videos (myRating=like + relatedPlaylists.likes)
  const likeStmt = db.prepare(`
    INSERT INTO likes (account_key, video_id, status, title, channel_id, channel_name, thumbnail, duration, updated_at)
    VALUES (?, ?, 'like', ?, ?, ?, ?, 0, ?)
    ON CONFLICT(account_key, video_id) DO UPDATE SET status = 'like', title = excluded.title, updated_at = excluded.updated_at
  `);

  const likesRes = await fetch(
    'https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&myRating=like&maxResults=30',
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (likesRes.ok) {
    const likesData = (await likesRes.json()) as any;
    for (const v of likesData.items || []) {
      if (v.id && v.snippet?.title) {
        likeStmt.run(
          accountKey,
          v.id,
          v.snippet.title,
          v.snippet.channelId || 'unknown',
          v.snippet.channelTitle || 'Creator',
          v.snippet.thumbnails?.high?.url || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
          nowIso
        );
        if (v.snippet.channelTitle) recordAffinity('channel', v.snippet.channelTitle.toLowerCase(), v.snippet.channelTitle, 2.5);
        for (const kw of extractKeywordsFromTitle(v.snippet.title)) recordAffinity('topic', kw, kw, 1.5);
        importedLikes++;
      }
    }
  }

  if (likesPlaylistId) {
    const llRes = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${encodeURIComponent(likesPlaylistId)}&maxResults=30`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    ).catch(() => null);
    if (llRes?.ok) {
      const llData = (await llRes.json()) as any;
      for (const it of llData.items || []) {
        const sn = it.snippet;
        const vidId = sn?.resourceId?.videoId;
        if (vidId && sn?.title) {
          likeStmt.run(
            accountKey,
            vidId,
            sn.title,
            sn.videoOwnerChannelId || 'unknown',
            sn.videoOwnerChannelTitle || 'Creator',
            sn.thumbnails?.high?.url || `https://i.ytimg.com/vi/${vidId}/hqdefault.jpg`,
            nowIso
          );
          if (sn.videoOwnerChannelTitle) recordAffinity('channel', sn.videoOwnerChannelTitle.toLowerCase(), sn.videoOwnerChannelTitle, 2);
          for (const kw of extractKeywordsFromTitle(sn.title)) recordAffinity('topic', kw, kw, 1.2);
          importedLikes++;
        }
      }
    }
  }

  db.prepare(`DELETE FROM feed_queries`).run();
  db.prepare(`UPDATE account_session SET synced_at = ? WHERE session_key = ?`).run(nowIso, getCurrentAccountSessionId());
  return { importedSubs, importedPlaylists, importedLikes };
}
