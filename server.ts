import crypto from 'crypto';
import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { fetchDevNews } from './server/newsFetcher.ts';
import {
  getPipelineProgress,
  runFullPipeline,
  runScheduledDailyJob,
  startDailyScheduler,
  uploadExistingEpisode,
} from './server/pipeline.ts';
import {
  deleteEpisodeRecord,
  loadStore,
  resolveSafeVideoPath,
  saveStore,
  updateSchedule,
} from './server/store.ts';
import type { ScheduleConfig } from './server/types.ts';
import {
  createYouTubeAuthUrl,
  disconnectYouTube,
  getPublicYouTubeStatus,
  handleYouTubeOAuthCallback,
} from './server/youtubeService.ts';

const PORT = 3000;

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // 1. Health & State Summary
  app.get('/api/state', (_req, res) => {
    const store = loadStore();
    res.json({
      schedule: store.schedule,
      youtube: getPublicYouTubeStatus(),
      episodes: store.episodes,
      newsCache: store.newsCache,
      pipeline: getPipelineProgress(),
    });
  });

  // 2. Refresh Free Dev News Feed
  app.post('/api/news/refresh', async (_req, res) => {
    try {
      const store = loadStore();
      const items = await fetchDevNews(store.schedule.sources);
      store.newsCache = {
        fetchedAt: new Date().toISOString(),
        items,
      };
      saveStore(store);
      res.json(store.newsCache);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch developer news.',
      });
    }
  });

  // 3. Update Daily Schedule & Automation Settings
  app.put('/api/schedule', (req, res) => {
    try {
      const body = req.body as Partial<ScheduleConfig>;
      const patch: Partial<ScheduleConfig> = {};

      if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
      if (typeof body.autoUpload === 'boolean') patch.autoUpload = body.autoUpload;
      if (body.scheduleMode === 'peak_youtube' || body.scheduleMode === 'custom') {
        patch.scheduleMode = body.scheduleMode;
      }
      if (
        body.peakSlot === 'auto' ||
        body.peakSlot === 'us_evening' ||
        body.peakSlot === 'eu_us_overlap'
      ) {
        patch.peakSlot = body.peakSlot;
      }
      if (
        body.dailyFormat === 'landscape' ||
        body.dailyFormat === 'short' ||
        body.dailyFormat === 'both'
      ) {
        patch.dailyFormat = body.dailyFormat;
      }
      if (typeof body.hourUtc === 'number' && body.hourUtc >= 0 && body.hourUtc <= 23) {
        patch.hourUtc = Math.floor(body.hourUtc);
      }
      if (typeof body.minuteUtc === 'number' && body.minuteUtc >= 0 && body.minuteUtc <= 59) {
        patch.minuteUtc = Math.floor(body.minuteUtc);
      }
      if (
        body.privacyStatus === 'public' ||
        body.privacyStatus === 'unlisted' ||
        body.privacyStatus === 'private'
      ) {
        patch.privacyStatus = body.privacyStatus;
      }
      if (typeof body.voice === 'string' && body.voice.startsWith('en-')) {
        patch.voice = body.voice;
      }
      if (typeof body.maxStories === 'number' && body.maxStories >= 2 && body.maxStories <= 8) {
        patch.maxStories = Math.floor(body.maxStories);
      }
      if (body.sources && typeof body.sources === 'object') {
        const current = loadStore().schedule.sources;
        patch.sources = {
          hackerNews:
            typeof body.sources.hackerNews === 'boolean'
              ? body.sources.hackerNews
              : current.hackerNews,
          devTo: typeof body.sources.devTo === 'boolean' ? body.sources.devTo : current.devTo,
          lobsters:
            typeof body.sources.lobsters === 'boolean'
              ? body.sources.lobsters
              : current.lobsters,
          githubBlog:
            typeof body.sources.githubBlog === 'boolean'
              ? body.sources.githubBlog
              : current.githubBlog,
        };
      }

      const updated = updateSchedule(patch);
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid schedule payload.',
      });
    }
  });

  // 4. Trigger Full Video Creation + Upload Pipeline Manually
  app.post('/api/pipeline/run', async (req, res) => {
    const body = (req.body || {}) as {
      storyIds?: string[];
      skipUpload?: boolean;
      format?: 'landscape' | 'short';
    };
    if (getPipelineProgress().running) {
      res.status(409).json({ error: 'Pipeline is already running.' });
      return;
    }
    // Kick off asynchronously so frontend polls live progress cleanly
    void runFullPipeline({
      trigger: 'manual',
      format: body.format === 'short' ? 'short' : 'landscape',
      storyIds: Array.isArray(body.storyIds) ? body.storyIds : undefined,
      skipUpload: Boolean(body.skipUpload),
    }).catch((err) => {
      console.error('Manual pipeline error:', err);
    });

    res.status(202).json({ started: true, pipeline: getPipelineProgress() });
  });

  app.get('/api/pipeline/progress', (_req, res) => {
    res.json(getPipelineProgress());
  });

  // External wake-up cron trigger for serverless / Cloud Run scale-to-zero reliability
  app.post('/api/cron/daily', (req, res) => {
    const expectedSecret = process.env.CRON_SECRET?.trim();
    if (!expectedSecret) {
      res.status(503).json({ error: 'CRON_SECRET is not configured on the server.' });
      return;
    }
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const a = Buffer.from(token);
    const b = Buffer.from(expectedSecret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const store = loadStore();
    if (!store.schedule.enabled) {
      res.json({ skipped: true, reason: 'Schedule is paused.' });
      return;
    }
    const todayUtc = new Date().toISOString().slice(0, 10);
    if (store.schedule.lastRunDateUtc === todayUtc) {
      res.json({ skipped: true, reason: 'Already ran today.' });
      return;
    }
    if (getPipelineProgress().running) {
      res.status(409).json({ error: 'Pipeline is already running.' });
      return;
    }

    void runScheduledDailyJob().catch((err) => {
      console.error('External cron pipeline error:', err);
    });
    res.status(202).json({ started: true, pipeline: getPipelineProgress() });
  });

  // 5. Upload or Delete Individual Episodes
  app.post('/api/episodes/:id/upload', async (req, res) => {
    try {
      const updated = await uploadExistingEpisode(req.params.id);
      res.json(updated);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'YouTube upload failed.',
      });
    }
  });

  app.delete('/api/episodes/:id', (req, res) => {
    const ok = deleteEpisodeRecord(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Episode not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  // 6. Stream Video & Thumbnail Safely (path-confined)
  app.get('/api/media/:filename', (req, res) => {
    const safePath = resolveSafeVideoPath(req.params.filename);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }
    res.sendFile(safePath);
  });

  // 7. YouTube OAuth 2.0 Popup Flow (Offline Refresh Token)
  app.get('/api/auth/youtube/url', (_req, res) => {
    try {
      const url = createYouTubeAuthUrl();
      res.json({ url });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to construct YouTube OAuth URL.',
      });
    }
  });

  app.post('/api/auth/youtube/exchange', async (req, res) => {
    try {
      const body = (req.body || {}) as { callbackUrl?: string };
      const raw = typeof body.callbackUrl === 'string' ? body.callbackUrl.trim() : '';
      if (!raw) {
        res.status(400).json({ error: 'Paste the full callback URL from the popup address bar.' });
        return;
      }
      let code = '';
      let state = '';
      try {
        const parsed = new URL(raw);
        code = parsed.searchParams.get('code') || '';
        state = parsed.searchParams.get('state') || '';
      } catch {
        res.status(400).json({ error: 'Invalid URL format. Paste the full https://... URL.' });
        return;
      }
      if (!code || !state) {
        res.status(400).json({
          error: 'The pasted URL is missing the code or state query parameter.',
        });
        return;
      }
      const youtube = await handleYouTubeOAuthCallback(code, state);
      res.json({ youtube });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to complete YouTube authorization.',
      });
    }
  });

  app.post('/api/auth/youtube/disconnect', (_req, res) => {
    disconnectYouTube();
    res.json({ youtube: getPublicYouTubeStatus() });
  });

  const safeJsonForHtmlScript = (value: unknown): string =>
    JSON.stringify(value).replace(/</g, '\\u003c');

  const escapeHtml = (value: string): string =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const handleOAuthCallbackRoute = async (req: express.Request, res: express.Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

    if (oauthError) {
      res.status(400).send(`
        <html><body style="font-family:sans-serif;background:#0B111E;color:#f8fafc;padding:32px;">
          <h2>YouTube Authorization Cancelled</h2>
          <p>${escapeHtml(oauthError)}</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'OAUTH_AUTH_ERROR', error: ${safeJsonForHtmlScript(oauthError)} }, '*');
              setTimeout(() => window.close(), 1200);
            }
          </script>
        </body></html>
      `);
      return;
    }

    try {
      const youtube = await handleYouTubeOAuthCallback(code, state);
      res.send(`
        <html><body style="font-family:sans-serif;background:#0B111E;color:#f8fafc;padding:32px;">
          <h2>YouTube Channel Connected</h2>
          <p>Offline upload access is active. You can close this window.</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS', youtube: ${safeJsonForHtmlScript(youtube)} }, '*');
              window.close();
            } else {
              window.location.href = '/';
            }
          </script>
        </body></html>
      `);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Authentication failed';
      res.status(400).send(`
        <html><body style="font-family:sans-serif;background:#0B111E;color:#f8fafc;padding:32px;">
          <h2>YouTube Connection Failed</h2>
          <p>${escapeHtml(message)}</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'OAUTH_AUTH_ERROR', error: ${safeJsonForHtmlScript(message)} }, '*');
            }
          </script>
        </body></html>
      `);
    }
  };

  app.get(['/auth/callback', '/auth/callback/'], handleOAuthCallbackRoute);

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // 8. Mount Vite Middleware in Dev, Static Dist in Production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DevCast Daily server listening on http://0.0.0.0:${PORT}`);
    startDailyScheduler();
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
