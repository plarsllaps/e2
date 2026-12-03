import crypto from 'crypto';
import fs from 'fs';
import { loadStore, resolveSafeVideoPath, setYouTubeTokens } from './store.ts';
import type { Episode, PublicYouTubeStatus, YouTubeTokenRecord } from './types.ts';

const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
];

const pendingOAuthStates = new Map<string, number>();

function cleanupExpiredStates() {
  const now = Date.now();
  for (const [state, expiresAt] of pendingOAuthStates.entries()) {
    if (expiresAt < now) {
      pendingOAuthStates.delete(state);
    }
  }
}

export function isYouTubeOAuthConfigured(): boolean {
  return Boolean(
    process.env.YOUTUBE_CLIENT_ID?.trim() && process.env.YOUTUBE_CLIENT_SECRET?.trim(),
  );
}

export function getYouTubeRedirectUri(): string {
  const rawAppUrl = process.env.APP_URL?.trim();
  if (rawAppUrl && rawAppUrl !== 'MY_APP_URL' && rawAppUrl.startsWith('http')) {
    return `${rawAppUrl.replace(/\/+$/, '')}/auth/callback`;
  }
  return 'http://localhost:3000/auth/callback';
}

export function getPublicYouTubeStatus(): PublicYouTubeStatus {
  const store = loadStore();
  const tokens = store.youtubeTokens;
  return {
    configured: isYouTubeOAuthConfigured(),
    connected: Boolean(tokens?.refreshToken || tokens?.accessToken),
    hasRefreshToken: Boolean(tokens?.refreshToken),
    channelId: tokens?.channelId,
    channelTitle: tokens?.channelTitle,
    channelThumbnail: tokens?.channelThumbnail,
    subscriberCount: tokens?.subscriberCount,
    connectedAt: tokens?.connectedAt,
    tokenExpiresAt: tokens?.expiresAt,
    redirectUri: getYouTubeRedirectUri(),
  };
}

export function createYouTubeAuthUrl(): string {
  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error(
      'YOUTUBE_CLIENT_ID is not configured. Add YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in Settings > Secrets.',
    );
  }
  cleanupExpiredStates();
  const state = crypto.randomBytes(24).toString('hex');
  pendingOAuthStates.set(state, Date.now() + 10 * 60 * 1000);

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getYouTubeRedirectUri(),
    response_type: 'code',
    scope: YOUTUBE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function handleYouTubeOAuthCallback(
  code: string,
  state: string,
): Promise<PublicYouTubeStatus> {
  cleanupExpiredStates();
  const stateExpiry = pendingOAuthStates.get(state);
  if (!stateExpiry || stateExpiry < Date.now()) {
    throw new Error('Invalid or expired OAuth state parameter.');
  }
  pendingOAuthStates.delete(state);

  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim();
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('YOUTUBE_CLIENT_ID or YOUTUBE_CLIENT_SECRET is missing.');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: getYouTubeRedirectUri(),
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Token exchange failed (${tokenRes.status}): ${errText}`);
  }

  const tokenData = (await tokenRes.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };

  const existing = loadStore().youtubeTokens;
  const refreshToken = tokenData.refresh_token || existing?.refreshToken || '';
  if (!refreshToken) {
    throw new Error(
      'Google did not return an offline refresh token. Remove app access in Google Account permissions and reconnect.',
    );
  }

  // Fetch channel info
  const chanRes = await fetch(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
    {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
      signal: AbortSignal.timeout(15_000),
    },
  );

  let channelId = 'unknown';
  let channelTitle = 'Connected YouTube Channel';
  let channelThumbnail = '';
  let subscriberCount = '0';

  if (chanRes.ok) {
    const chanJson = (await chanRes.json()) as {
      items?: Array<{
        id: string;
        snippet?: {
          title?: string;
          thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
        };
        statistics?: { subscriberCount?: string };
      }>;
    };
    const ch = chanJson.items?.[0];
    if (ch) {
      channelId = ch.id;
      channelTitle = ch.snippet?.title || channelTitle;
      channelThumbnail =
        ch.snippet?.thumbnails?.medium?.url || ch.snippet?.thumbnails?.default?.url || '';
      subscriberCount = ch.statistics?.subscriberCount || '0';
    }
  }

  const record: YouTubeTokenRecord = {
    accessToken: tokenData.access_token,
    refreshToken,
    expiresAt: Date.now() + (tokenData.expires_in ?? 3600) * 1000,
    channelId,
    channelTitle,
    channelThumbnail,
    subscriberCount,
    connectedAt: new Date().toISOString(),
  };

  setYouTubeTokens(record);
  return getPublicYouTubeStatus();
}

export function disconnectYouTube(): void {
  setYouTubeTokens(null);
}

export async function getValidYouTubeAccessToken(): Promise<string> {
  const store = loadStore();
  const tokens = store.youtubeTokens;
  if (!tokens) {
    throw new Error('YouTube channel is not connected.');
  }

  // Reuse access token if still valid for at least 2 minutes
  if (tokens.accessToken && Date.now() < tokens.expiresAt - 120_000) {
    return tokens.accessToken;
  }

  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim();
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('YOUTUBE_CLIENT_ID or YOUTUBE_CLIENT_SECRET is not configured.');
  }
  if (!tokens.refreshToken) {
    throw new Error('No offline refresh token available. Reconnect your YouTube channel.');
  }

  const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: tokens.refreshToken,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!refreshRes.ok) {
    const errText = await refreshRes.text();
    throw new Error(`Failed to refresh YouTube access token (${refreshRes.status}): ${errText}`);
  }

  const refreshed = (await refreshRes.json()) as {
    access_token: string;
    expires_in?: number;
  };

  setYouTubeTokens({
    ...tokens,
    accessToken: refreshed.access_token,
    expiresAt: Date.now() + (refreshed.expires_in ?? 3600) * 1000,
  });

  return refreshed.access_token;
}

export async function uploadEpisodeToYouTube(
  episode: Episode,
): Promise<{ youtubeVideoId: string; youtubeUrl: string }> {
  if (!episode.videoFilename) {
    throw new Error('Episode has no rendered MP4 video file.');
  }
  const videoPath = resolveSafeVideoPath(episode.videoFilename);
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error('Rendered MP4 file could not be found on disk.');
  }

  const accessToken = await getValidYouTubeAccessToken();
  const videoBuffer = fs.readFileSync(videoPath);

  const cleanTitle = episode.title.replace(/^\[AI\]\s*/i, '').trim();
  const sourceNames = Array.from(new Set(episode.stories.map((s) => s.sourceLabel))).join(', ');
  const storyLinks = episode.stories
    .map((s, idx) => `${idx + 1}. ${s.title} (${s.sourceLabel})\n${s.url}`)
    .join('\n\n');

  let finalDescription = episode.description
    .replace(/^\[AI-Generated Video\]\s*/i, '')
    .trim();
  if (!/sources:/i.test(finalDescription) && episode.stories.length > 0) {
    finalDescription += `\n\nSources: ${sourceNames}\n\n${storyLinks}`;
  }

  const mergedTags = Array.from(
    new Set(['ai', 'developer news', ...episode.tags]),
  ).slice(0, 15);

  const metadata = {
    snippet: {
      title: cleanTitle.slice(0, 100),
      description: finalDescription.slice(0, 5000),
      tags: mergedTags,
      categoryId: '28', // Science & Technology
    },
    status: {
      privacyStatus: episode.privacyStatus,
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: true,
    },
  };

  // 1. Initiate Resumable Upload Session
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(videoBuffer.byteLength),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify(metadata),
      signal: AbortSignal.timeout(20_000),
    },
  );

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`YouTube upload initialization failed (${initRes.status}): ${errText}`);
  }

  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    throw new Error('YouTube API did not return a resumable upload location header.');
  }

  // 2. Upload MP4 payload
  const uploadRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Length': String(videoBuffer.byteLength),
      'Content-Type': 'video/mp4',
    },
    body: videoBuffer,
    signal: AbortSignal.timeout(120_000),
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`YouTube video upload failed (${uploadRes.status}): ${errText}`);
  }

  const uploaded = (await uploadRes.json()) as { id: string };
  const youtubeVideoId = uploaded.id;
  const youtubeUrl = `https://www.youtube.com/watch?v=${youtubeVideoId}`;

  // 3. Best-effort custom thumbnail upload (some unverified YouTube channels restrict custom thumbnails)
  if (episode.thumbnailFilename) {
    const thumbPath = resolveSafeVideoPath(episode.thumbnailFilename);
    if (thumbPath && fs.existsSync(thumbPath)) {
      try {
        const thumbBuffer = fs.readFileSync(thumbPath);
        await fetch(
          `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(youtubeVideoId)}&uploadType=media`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'image/jpeg',
              'Content-Length': String(thumbBuffer.byteLength),
            },
            body: thumbBuffer,
            signal: AbortSignal.timeout(15_000),
          },
        );
      } catch {
        // Ignore custom thumbnail failure so video upload remains successful
      }
    }
  }

  return { youtubeVideoId, youtubeUrl };
}
