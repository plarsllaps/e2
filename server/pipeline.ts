import crypto from 'crypto';
import cron from 'node-cron';
import { fetchDevNews } from './newsFetcher.ts';
import { generateEpisodeScript } from './scriptGenerator.ts';
import { loadStore, saveStore, updateSchedule, upsertEpisode } from './store.ts';
import type { Episode, PipelineProgress } from './types.ts';
import { renderEpisodeVideo } from './videoRenderer.ts';
import { getPublicYouTubeStatus, uploadEpisodeToYouTube } from './youtubeService.ts';

let progress: PipelineProgress = {
  running: false,
  stage: 'idle',
  progressPct: 0,
  message: 'Ready for scheduled or manual run',
};

export function getPipelineProgress(): PipelineProgress {
  return { ...progress };
}

function setProgress(patch: Partial<PipelineProgress>) {
  progress = { ...progress, ...patch };
}

function getTodayUtcDateStr(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

export async function runFullPipeline(options: {
  trigger: 'scheduled' | 'manual';
  storyIds?: string[];
  skipUpload?: boolean;
}): Promise<Episode> {
  if (progress.running) {
    throw new Error('A video pipeline run is already in progress.');
  }

  const now = new Date();
  const dateStr = getTodayUtcDateStr(now);
  const episodeId = `${dateStr}_${crypto.randomBytes(3).toString('hex')}`;
  const store = loadStore();
  const schedule = store.schedule;

  setProgress({
    running: true,
    trigger: options.trigger,
    stage: 'fetching_news',
    progressPct: 8,
    message: 'Fetching zero-cost developer news feeds...',
    startedAt: now.toISOString(),
    episodeId,
    error: undefined,
  });

  try {
    // 1. Fetch or select stories
    const allNews = await fetchDevNews(schedule.sources);
    store.newsCache = {
      fetchedAt: new Date().toISOString(),
      items: allNews,
    };
    saveStore(store);

    let selectedStories = allNews;
    if (options.storyIds && options.storyIds.length > 0) {
      const idSet = new Set(options.storyIds);
      const matched = allNews.filter((s) => idSet.has(s.id));
      if (matched.length > 0) {
        selectedStories = matched;
      }
    }
    selectedStories = selectedStories.slice(0, Math.min(8, Math.max(2, schedule.maxStories)));
    if (selectedStories.length === 0) {
      throw new Error('No developer news articles could be retrieved from public feeds.');
    }

    // 2. Generate zero-cost script
    setProgress({
      stage: 'writing_script',
      progressPct: 20,
      message: `Writing broadcast script for ${selectedStories.length} developer stories...`,
    });
    const script = await generateEpisodeScript(selectedStories, now);

    const draftEpisode: Episode = {
      id: episodeId,
      dateStr,
      trigger: options.trigger,
      title: script.youtubeTitle,
      description: script.youtubeDescription,
      tags: script.tags,
      status: 'rendering',
      uploadStatus: 'pending',
      privacyStatus: schedule.privacyStatus,
      durationSec: 0,
      fileSizeBytes: 0,
      ttsEngine: 'msedge-neural',
      scriptEngine: script.generatedBy,
      costUsd: 0,
      stories: selectedStories,
      segments: script.segments,
      createdAt: now.toISOString(),
    };
    upsertEpisode(draftEpisode);

    // 3. Render 1080p MP4 + Neural Voiceover
    const rendered = await renderEpisodeVideo(
      episodeId,
      dateStr,
      script,
      schedule.voice,
      (stage, pct, msg) => {
        setProgress({ stage, progressPct: pct, message: msg });
      },
    );

    const renderedEpisode: Episode = {
      ...draftEpisode,
      status: 'rendered',
      videoFilename: rendered.videoFilename,
      thumbnailFilename: rendered.thumbnailFilename,
      durationSec: rendered.durationSec,
      fileSizeBytes: rendered.fileSizeBytes,
      ttsEngine: rendered.ttsEngine,
      segments: rendered.segments,
    };
    upsertEpisode(renderedEpisode);

    // 4. Autonomous YouTube Upload (if connected & enabled)
    const ytStatus = getPublicYouTubeStatus();
    const shouldUpload =
      !options.skipUpload &&
      (options.trigger === 'scheduled' ? schedule.autoUpload : schedule.autoUpload) &&
      ytStatus.connected;

    if (shouldUpload) {
      setProgress({
        stage: 'uploading_youtube',
        progressPct: 92,
        message: 'Uploading 1080p video to YouTube via offline refresh token...',
      });
      renderedEpisode.status = 'uploading';
      renderedEpisode.uploadStatus = 'uploading';
      upsertEpisode(renderedEpisode);

      try {
        const uploaded = await uploadEpisodeToYouTube(renderedEpisode);
        renderedEpisode.status = 'uploaded';
        renderedEpisode.uploadStatus = 'uploaded';
        renderedEpisode.youtubeVideoId = uploaded.youtubeVideoId;
        renderedEpisode.youtubeUrl = uploaded.youtubeUrl;
        renderedEpisode.uploadedAt = new Date().toISOString();
        upsertEpisode(renderedEpisode);
      } catch (uploadErr) {
        const errMsg = uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
        renderedEpisode.status = 'rendered';
        renderedEpisode.uploadStatus = 'failed';
        renderedEpisode.uploadError = errMsg;
        upsertEpisode(renderedEpisode);
        throw uploadErr;
      }
    } else {
      renderedEpisode.uploadStatus = 'skipped';
      renderedEpisode.uploadError = ytStatus.connected
        ? 'Auto-upload disabled in schedule settings.'
        : 'YouTube channel not connected yet.';
      upsertEpisode(renderedEpisode);
    }

    updateSchedule({
      ...(options.trigger === 'scheduled' ? { lastRunDateUtc: dateStr } : {}),
      lastRunAt: new Date().toISOString(),
    });

    setProgress({
      running: false,
      stage: 'completed',
      progressPct: 100,
      message:
        renderedEpisode.uploadStatus === 'uploaded'
          ? 'Daily video generated and uploaded to YouTube.'
          : '1080p video rendered locally.',
    });

    return renderedEpisode;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    setProgress({
      running: false,
      stage: 'failed',
      progressPct: 0,
      message: `Pipeline failed: ${message}`,
      error: message,
    });
    throw err;
  }
}

export async function uploadExistingEpisode(episodeId: string): Promise<Episode> {
  const store = loadStore();
  const ep = store.episodes.find((e) => e.id === episodeId);
  if (!ep) {
    throw new Error('Episode not found.');
  }
  ep.status = 'uploading';
  ep.uploadStatus = 'uploading';
  ep.uploadError = undefined;
  upsertEpisode(ep);

  try {
    const uploaded = await uploadEpisodeToYouTube(ep);
    ep.status = 'uploaded';
    ep.uploadStatus = 'uploaded';
    ep.youtubeVideoId = uploaded.youtubeVideoId;
    ep.youtubeUrl = uploaded.youtubeUrl;
    ep.uploadedAt = new Date().toISOString();
    upsertEpisode(ep);
    return ep;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ep.status = 'rendered';
    ep.uploadStatus = 'failed';
    ep.uploadError = msg;
    upsertEpisode(ep);
    throw err;
  }
}

let schedulerStarted = false;

function resolveTargetUtcForDate(
  schedule: ReturnType<typeof loadStore>['schedule'],
  date: Date,
): { hourUtc: number; minuteUtc: number } {
  if (schedule.scheduleMode === 'peak_youtube') {
    if (schedule.peakSlot === 'us_evening') {
      return { hourUtc: 21, minuteUtc: 0 };
    }
    if (schedule.peakSlot === 'eu_us_overlap') {
      return { hourUtc: 15, minuteUtc: 0 };
    }
    // Auto peak: Weekdays 19:00 UTC (2 PM EST / 7 PM GMT), Weekends 15:00 UTC (10 AM EST / 3 PM GMT)
    const day = date.getUTCDay();
    const isWeekend = day === 0 || day === 6;
    return { hourUtc: isWeekend ? 15 : 19, minuteUtc: 0 };
  }
  return { hourUtc: schedule.hourUtc, minuteUtc: schedule.minuteUtc };
}

async function checkAndRunScheduledJob() {
  if (progress.running) return;
  const store = loadStore();
  const { schedule } = store;
  if (!schedule.enabled) return;

  const now = new Date();
  const todayUtc = getTodayUtcDateStr(now);
  if (schedule.lastRunDateUtc === todayUtc) return;

  const target = resolveTargetUtcForDate(schedule, now);
  const nowMinutesUtc = now.getUTCHours() * 60 + now.getUTCMinutes();
  const targetMinutesUtc = target.hourUtc * 60 + target.minuteUtc;

  // Trigger when current UTC clock reaches or passes the daily target time
  if (nowMinutesUtc >= targetMinutesUtc) {
    // Only auto-trigger an unattended catch-up if YouTube is connected OR it's within 5 minutes of exact scheduled time
    const ytConnected = getPublicYouTubeStatus().connected;
    const isExactWindow = nowMinutesUtc - targetMinutesUtc <= 5;
    if (ytConnected || isExactWindow) {
      console.log(`[DevCast Scheduler] Starting autonomous daily run for ${todayUtc}...`);
      try {
        await runFullPipeline({ trigger: 'scheduled' });
      } catch (err) {
        console.error('[DevCast Scheduler] Autonomous daily run failed:', err);
      }
    }
  }
}

export function startDailyScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  // Minute-precision cron check
  cron.schedule('* * * * *', () => {
    void checkAndRunScheduledJob();
  });

  // Check shortly after server boot in case container woke up after scheduled UTC window
  setTimeout(() => {
    void checkAndRunScheduledJob();
  }, 5000);
}
