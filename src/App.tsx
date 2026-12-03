import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  KeyRound,
  Play,
  Radio,
  Smartphone,
  X,
} from 'lucide-react';
import { EpisodeQueuePanel } from './components/EpisodeQueuePanel';
import { NewsFeedPanel } from './components/NewsFeedPanel';
import { ScheduleAuthPanel } from './components/ScheduleAuthPanel';
import { VideoPreviewPlayer } from './components/VideoPreviewPlayer';
import type {
  AppStateResponse,
  PipelineProgress,
  ScheduleConfig,
  VideoFormat,
} from './types';

type ActiveView = 'overview' | 'queue' | 'news' | 'schedule';

function resolveTargetForDate(
  schedule: ScheduleConfig,
  date: Date,
): { hourUtc: number; minuteUtc: number } {
  if (schedule.scheduleMode === 'peak_youtube') {
    if (schedule.peakSlot === 'us_evening') return { hourUtc: 21, minuteUtc: 0 };
    if (schedule.peakSlot === 'eu_us_overlap') return { hourUtc: 15, minuteUtc: 0 };
    const day = date.getUTCDay();
    const isWeekend = day === 0 || day === 6;
    return { hourUtc: isWeekend ? 15 : 19, minuteUtc: 0 };
  }
  return { hourUtc: schedule.hourUtc, minuteUtc: schedule.minuteUtc };
}

function computeNextRunCountdown(schedule: ScheduleConfig | undefined): {
  nextLabel: string;
  countdown: string;
} {
  if (!schedule || !schedule.enabled) {
    return { nextLabel: 'Paused', countdown: '--:--:--' };
  }
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const todayTarget = resolveTargetForDate(schedule, now);
  const next = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      todayTarget.hourUtc,
      todayTarget.minuteUtc,
      0,
      0,
    ),
  );
  if (next.getTime() <= now.getTime() || schedule.lastRunDateUtc === todayStr) {
    next.setUTCDate(next.getUTCDate() + 1);
    const tomorrowTarget = resolveTargetForDate(schedule, next);
    next.setUTCHours(tomorrowTarget.hourUtc, tomorrowTarget.minuteUtc, 0, 0);
  }
  const diffMs = Math.max(0, next.getTime() - now.getTime());
  const hrs = Math.floor(diffMs / 3600000);
  const mins = Math.floor((diffMs % 3600000) / 60000);
  const secs = Math.floor((diffMs % 60000) / 1000);
  const targetHour = next.getUTCHours();
  const targetMin = next.getUTCMinutes();
  const modeTag = schedule.scheduleMode === 'peak_youtube' ? 'Peak · ' : '';
  return {
    nextLabel: `${modeTag}${String(targetHour).padStart(2, '0')}:${String(targetMin).padStart(2, '0')} UTC`,
    countdown: `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
  };
}

export default function App() {
  const [state, setState] = useState<AppStateResponse | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>('overview');
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string | null>(null);
  const [isRefreshingNews, setIsRefreshingNews] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerInfo, setBannerInfo] = useState<string | null>(null);
  const [tickNow, setTickNow] = useState(Date.now());

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error('Failed to load studio state.');
      const data = (await res.json()) as AppStateResponse;
      setState(data);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to reach backend server.');
    }
  }, []);

  useEffect(() => {
    void fetchState();
  }, [fetchState, activeView]);

  useEffect(() => {
    const onFocus = () => {
      void fetchState();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchState]);

  // Live 1-second clock tick for UTC countdown display
  useEffect(() => {
    const timer = setInterval(() => setTickNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Poll pipeline progress while rendering/uploading
  useEffect(() => {
    if (!state?.pipeline.running) return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch('/api/pipeline/progress');
        if (!res.ok) return;
        const prog = (await res.json()) as PipelineProgress;
        setState((prev) => (prev ? { ...prev, pipeline: prog } : prev));
        if (!prog.running) {
          void fetchState();
        }
      } catch {
        // Ignore transient poll error
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [state?.pipeline.running, fetchState]);

  // Listen for YouTube OAuth popup completion
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const origin = event.origin;
      const isAllowedOrigin =
        origin === window.location.origin ||
        origin.endsWith('.run.app') ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      if (!isAllowedOrigin) {
        return;
      }
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        setBannerError(null);
        setBannerInfo('YouTube channel connected with offline upload refresh token.');
        void fetchState();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setBannerError(event.data.error || 'YouTube OAuth connection failed.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [fetchState]);

  const handleTriggerPipeline = async (storyIds?: string[], format?: VideoFormat) => {
    setBannerError(null);
    setBannerInfo(null);
    try {
      const res = await fetch('/api/pipeline/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storyIds, format }),
      });
      const payload = (await res.json()) as { error?: string; pipeline?: PipelineProgress };
      if (!res.ok) {
        throw new Error(payload.error || 'Failed to start video pipeline.');
      }
      if (payload.pipeline) {
        setState((prev) => (prev ? { ...prev, pipeline: payload.pipeline! } : prev));
      }
      setActiveView('overview');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Pipeline error.');
    }
  };

  const handleRefreshNews = async () => {
    setIsRefreshingNews(true);
    setBannerError(null);
    try {
      const res = await fetch('/api/news/refresh', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'News refresh failed.');
      setState((prev) => (prev ? { ...prev, newsCache: data } : prev));
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to refresh news feeds.');
    } finally {
      setIsRefreshingNews(false);
    }
  };

  const handleUpdateSchedule = async (patch: Partial<ScheduleConfig>) => {
    setBannerError(null);
    try {
      const res = await fetch('/api/schedule', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save schedule.');
      setState((prev) => (prev ? { ...prev, schedule: data } : prev));
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to update schedule.');
    }
  };

  const handleConnectYouTube = async () => {
    setBannerError(null);
    try {
      const res = await fetch('/api/auth/youtube/url');
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Could not obtain Google OAuth URL.');
      }
      const popup = window.open(data.url, 'youtube_oauth', 'width=600,height=720');
      if (!popup) {
        setBannerError('Popup blocked by browser. Allow popups for this preview to sign in.');
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'YouTube OAuth failed.');
    }
  };

  const handleDisconnectYouTube = async () => {
    setBannerError(null);
    try {
      const res = await fetch('/api/auth/youtube/disconnect', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error('Disconnect failed.');
      setState((prev) => (prev ? { ...prev, youtube: data.youtube } : prev));
      setBannerInfo('YouTube channel disconnected.');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Disconnect failed.');
    }
  };

  const handleExchangeCallbackUrl = async (callbackUrl: string) => {
    setBannerError(null);
    const res = await fetch('/api/auth/youtube/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callbackUrl }),
    });
    const data = (await res.json()) as { youtube?: AppStateResponse['youtube']; error?: string };
    if (!res.ok || !data.youtube) {
      const msg = data.error || 'Failed to complete YouTube authorization.';
      setBannerError(msg);
      throw new Error(msg);
    }
    setState((prev) => (prev ? { ...prev, youtube: data.youtube! } : prev));
    setBannerInfo('YouTube channel connected with offline upload refresh token.');
  };

  const handleUploadEpisode = async (episodeId: string) => {
    setBannerError(null);
    try {
      const res = await fetch(`/api/episodes/${encodeURIComponent(episodeId)}/upload`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'YouTube upload failed.');
      setBannerInfo(`Uploaded "${data.title}" to YouTube.`);
      await fetchState();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'YouTube upload failed.');
      await fetchState();
    }
  };

  const handleDeleteEpisode = async (episodeId: string) => {
    setBannerError(null);
    try {
      const res = await fetch(`/api/episodes/${encodeURIComponent(episodeId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Failed to delete episode.');
      if (selectedEpisodeId === episodeId) {
        setSelectedEpisodeId(null);
      }
      await fetchState();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to delete episode.');
    }
  };

  const episodes = state?.episodes ?? [];
  const activeEpisode =
    episodes.find((ep) => ep.id === selectedEpisodeId) ?? episodes[0] ?? null;
  const uploadedCount = episodes.filter((e) => e.uploadStatus === 'uploaded').length;
  const pipeline = state?.pipeline ?? {
    running: false,
    stage: 'idle',
    progressPct: 0,
    message: 'Loading studio...',
  };
  const { nextLabel, countdown } = computeNextRunCountdown(state?.schedule);
  void tickNow;

  return (
    <div className="min-h-screen bg-[#0B111E] text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-800 bg-[#0D1424]">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-8 px-6 py-4">
          <a
            href="/"
            className="text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            DevCast Daily
          </a>

          <nav className="flex items-center gap-6 overflow-x-auto">
            {(
              [
                { id: 'overview', label: 'Overview' },
                { id: 'queue', label: 'Episode Queue' },
                { id: 'news', label: 'News Sources' },
                { id: 'schedule', label: 'Schedule & Auth' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`border-b-2 pb-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeView === item.id
                    ? 'border-red-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={() => handleTriggerPipeline()}
            disabled={pipeline.running}
            className="inline-flex items-center gap-2 rounded-md bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5" />
            {pipeline.running ? 'Rendering...' : 'Generate Episode'}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1320px] px-6 py-8">
        {/* Inline Alerts */}
        {bannerError && (
          <div className="mb-6 flex items-center justify-between gap-4 rounded-md border border-red-900/80 bg-red-950/40 px-4 py-3 text-xs text-red-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-red-400 shrink-0" />
              <span>{bannerError}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              aria-label="Dismiss error"
              className="text-red-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {bannerInfo && (
          <div className="mb-6 flex items-center justify-between gap-4 rounded-md border border-emerald-900/80 bg-emerald-950/40 px-4 py-3 text-xs text-emerald-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>{bannerInfo}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerInfo(null)}
              aria-label="Dismiss notice"
              className="text-emerald-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {activeView === 'overview' && (
          <div className="space-y-6">
            {/* Hero 2-Column Split */}
            <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <VideoPreviewPlayer
                  episode={activeEpisode}
                  isPipelineRunning={pipeline.running}
                  youtubeConnected={Boolean(state?.youtube.connected)}
                  onGenerateNow={() => handleTriggerPipeline(undefined, 'landscape')}
                  onGenerateShort={() => handleTriggerPipeline(undefined, 'short')}
                  onUploadEpisode={handleUploadEpisode}
                />
              </div>

              {/* Right Column: Autonomous Daily Automation Panel */}
              <div className="flex flex-col justify-between rounded-lg border border-slate-800 bg-[#11192A] p-6 lg:col-span-5">
                <div className="space-y-6">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-100">
                        Autonomous Daily Pipeline
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-400">
                        Automated video creation and unattended YouTube publishing
                      </p>
                    </div>
                  </div>

                  {/* Live Pipeline Progress */}
                  <div className="border-b border-slate-800 pb-5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200">
                        {pipeline.running ? 'Pipeline Active' : 'Pipeline Standby'}
                      </span>
                      <span className="font-mono text-slate-400 tabular-nums">
                        {pipeline.progressPct}%
                      </span>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#0B111E]">
                      <div
                        className="h-full bg-red-600 transition-all duration-300"
                        style={{ width: `${pipeline.progressPct}%` }}
                      />
                    </div>
                    <p className="mt-2 text-xs text-slate-400">{pipeline.message}</p>
                  </div>

                  {/* Daily Schedule Summary */}
                  <div className="space-y-3 border-b border-slate-800 pb-5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 text-slate-300">
                        <CalendarClock className="h-4 w-4 text-slate-400" />
                        Daily Schedule
                      </span>
                      <span className="font-mono text-slate-100 tabular-nums">
                        {state?.schedule.enabled ? `Active · ${nextLabel}` : 'Paused'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Next Automatic Run</span>
                      <span className="font-mono text-slate-200 tabular-nums">{countdown}</span>
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Daily Format</span>
                      <span className="text-slate-200">
                        {state?.schedule.dailyFormat === 'short'
                          ? '9:16 YouTube Short (<60s)'
                          : state?.schedule.dailyFormat === 'both'
                            ? 'Both (16:9 + 9:16 Short)'
                            : '16:9 Widescreen (1080p)'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Auto-Upload Mode</span>
                      <span className="text-slate-200">
                        {state?.schedule.autoUpload
                          ? `Enabled (${state.schedule.privacyStatus})`
                          : 'Render Locally Only'}
                      </span>
                    </div>

                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => handleTriggerPipeline(undefined, 'short')}
                        disabled={pipeline.running}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Smartphone className="h-3.5 w-3.5 text-red-400" />
                        {pipeline.running && pipeline.format === 'short'
                          ? 'Rendering 9:16 Short...'
                          : 'Generate 9:16 Short Now (<60s)'}
                      </button>
                    </div>
                  </div>

                  {/* YouTube Auth Quick Status */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 text-slate-300">
                        <Radio className="h-4 w-4 text-slate-400" />
                        YouTube Channel
                      </span>
                      {state?.youtube.connected ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {state.youtube.channelTitle}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-400">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Not Connected
                        </span>
                      )}
                    </div>

                    {!state?.youtube.connected && (
                      <div className="space-y-3 pt-1">
                        <p className="text-xs text-slate-400">
                          Connect your channel once with offline OAuth permissions so daily runs
                          upload automatically without any user input.
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={
                              state?.youtube.configured
                                ? handleConnectYouTube
                                : () => setActiveView('schedule')
                            }
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            {state?.youtube.configured
                              ? 'Connect YouTube Channel'
                              : 'Configure YouTube OAuth'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveView('schedule')}
                            className="text-xs text-slate-400 underline hover:text-slate-200 whitespace-nowrap shrink-0"
                          >
                            Edit Schedule
                          </button>
                        </div>
                      </div>
                    )}

                    {state?.youtube.connected && (
                      <button
                        type="button"
                        onClick={() => setActiveView('schedule')}
                        className="text-xs text-slate-400 underline hover:text-slate-200"
                      >
                        Manage daily schedule & channel settings
                      </button>
                    )}
                  </div>
                </div>

                {/* Zero-Cost Architecture Summary */}
                <div className="mt-6 border-t border-slate-800 pt-4 text-xs text-slate-400">
                  Stack: Hacker News / DEV.to / Lobsters / GitHub RSS · Edge Neural TTS · Local
                  FFmpeg H.264 · YouTube Data API v3
                </div>
              </div>
            </div>

            {/* 4-Column Metrics Strip Below Hero Split */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-slate-800 bg-[#11192A] p-5">
                <p className="text-xs text-slate-400">Episodes Rendered</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                  {episodes.length}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#11192A] p-5">
                <p className="text-xs text-slate-400">Auto-Uploaded to YouTube</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                  {uploadedCount}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#11192A] p-5">
                <p className="text-xs text-slate-400">Next Daily Run</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                  {countdown}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#11192A] p-5">
                <p className="text-xs text-slate-400">Active News Sources</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                  {state
                    ? `${Object.values(state.schedule.sources).filter(Boolean).length} / 4`
                    : '4 / 4'}
                </p>
              </div>
            </div>
          </div>
        )}

        {activeView === 'queue' && (
          <EpisodeQueuePanel
            episodes={episodes}
            youtubeConnected={Boolean(state?.youtube.connected)}
            onSelectEpisode={(id) => {
              setSelectedEpisodeId(id);
              setActiveView('overview');
            }}
            onUploadEpisode={handleUploadEpisode}
            onDeleteEpisode={handleDeleteEpisode}
            onGenerateNow={() => handleTriggerPipeline(undefined, 'landscape')}
            onGenerateShort={() => handleTriggerPipeline(undefined, 'short')}
            isPipelineRunning={pipeline.running}
          />
        )}

        {activeView === 'news' && (
          <NewsFeedPanel
            items={state?.newsCache.items ?? []}
            fetchedAt={state?.newsCache.fetchedAt ?? null}
            maxStories={state?.schedule.maxStories ?? 5}
            isRefreshing={isRefreshingNews}
            isPipelineRunning={pipeline.running}
            onRefreshNews={handleRefreshNews}
            onGenerateFromSelection={(ids, fmt) => handleTriggerPipeline(ids, fmt)}
          />
        )}

        {activeView === 'schedule' && state && (
          <ScheduleAuthPanel
            schedule={state.schedule}
            youtube={state.youtube}
            onUpdateSchedule={handleUpdateSchedule}
            onConnectYouTube={handleConnectYouTube}
            onDisconnectYouTube={handleDisconnectYouTube}
            onExchangeCallbackUrl={handleExchangeCallbackUrl}
          />
        )}
      </main>
    </div>
  );
}
