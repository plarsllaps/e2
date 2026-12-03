import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Unlink,
  AlertCircle,
} from 'lucide-react';
import type { DailyPublishFormat, PublicYouTubeStatus, ScheduleConfig } from '../types';

interface ScheduleAuthPanelProps {
  schedule: ScheduleConfig;
  youtube: PublicYouTubeStatus;
  onUpdateSchedule: (patch: Partial<ScheduleConfig>) => Promise<void>;
  onConnectYouTube: () => Promise<void>;
  onDisconnectYouTube: () => Promise<void>;
  onExchangeCallbackUrl: (callbackUrl: string) => Promise<void>;
}

const VOICES = [
  { id: 'en-US-AndrewNeural', label: 'Andrew (US · Warm Broadcast)' },
  { id: 'en-US-AvaNeural', label: 'Ava (US · Clear Editorial)' },
  { id: 'en-US-BrianNeural', label: 'Brian (US · Deep Technical)' },
  { id: 'en-GB-RyanNeural', label: 'Ryan (UK · Crisp Anchor)' },
  { id: 'en-AU-WilliamNeural', label: 'William (AU · Natural)' },
];

export function ScheduleAuthPanel({
  schedule,
  youtube,
  onUpdateSchedule,
  onConnectYouTube,
  onDisconnectYouTube,
  onExchangeCallbackUrl,
}: ScheduleAuthPanelProps) {
  const [copiedUri, setCopiedUri] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pastedUrl, setPastedUrl] = useState('');
  const [exchanging, setExchanging] = useState(false);

  const handleCopyUri = async () => {
    try {
      await navigator.clipboard.writeText(youtube.redirectUri);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handlePatch = async (patch: Partial<ScheduleConfig>) => {
    setSaving(true);
    try {
      await onUpdateSchedule(patch);
    } finally {
      setSaving(false);
    }
  };

  const effectiveUtcHour =
    schedule.scheduleMode === 'peak_youtube'
      ? schedule.peakSlot === 'us_evening'
        ? 21
        : schedule.peakSlot === 'eu_us_overlap'
          ? 15
          : new Date().getUTCDay() === 0 || new Date().getUTCDay() === 6
            ? 15
            : 19
      : schedule.hourUtc;
  const effectiveUtcMin = schedule.scheduleMode === 'peak_youtube' ? 0 : schedule.minuteUtc;

  // Compute local equivalent time for the active UTC hour/minute
  const refDate = new Date();
  refDate.setUTCHours(effectiveUtcHour, effectiveUtcMin, 0, 0);
  const localEquivalent = refDate.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left Column: Daily Autonomous Schedule */}
      <section className="rounded-lg border border-slate-800 bg-[#11192A] p-6 lg:col-span-7">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Daily Autonomous Upload Schedule
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Runs automatically once every 24 hours on the server without user input.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handlePatch({ enabled: !schedule.enabled })}
            disabled={saving}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              schedule.enabled
                ? 'bg-emerald-700 text-white hover:bg-emerald-600'
                : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {schedule.enabled ? 'Scheduler Active' : 'Scheduler Paused'}
          </button>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-300">
              Publishing Timing Mode
            </label>
            <div className="mt-2 grid grid-cols-2 gap-1 rounded-md bg-[#0B111E] p-1">
              <button
                type="button"
                onClick={() => handlePatch({ scheduleMode: 'peak_youtube' })}
                className={`rounded py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  schedule.scheduleMode === 'peak_youtube'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Peak YouTube Hours
              </button>
              <button
                type="button"
                onClick={() => handlePatch({ scheduleMode: 'custom' })}
                className={`rounded py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  schedule.scheduleMode === 'custom'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Custom UTC Time
              </button>
            </div>

            {schedule.scheduleMode === 'peak_youtube' ? (
              <div className="mt-3 space-y-2">
                <select
                  aria-label="Peak YouTube Browsing Window"
                  value={schedule.peakSlot}
                  onChange={(e) =>
                    handlePatch({
                      peakSlot: e.target.value as ScheduleConfig['peakSlot'],
                    })
                  }
                  className="w-full rounded-md border border-slate-700 bg-[#0B111E] px-3 py-2 text-xs text-slate-100 focus:border-red-500 focus:outline-none"
                >
                  <option value="auto">
                    Smart Peak Auto (Weekdays 19:00 UTC · Weekends 15:00 UTC)
                  </option>
                  <option value="us_evening">
                    US Evening Rush (21:00 UTC · 4 PM EST)
                  </option>
                  <option value="eu_us_overlap">
                    US Morning + EU Afternoon (15:00 UTC · 10 AM EST)
                  </option>
                </select>
                <p className="font-mono text-xs text-slate-400 tabular-nums">
                  Today&apos;s peak run: {String(effectiveUtcHour).padStart(2, '0')}:00 UTC (Local:{' '}
                  {localEquivalent})
                </p>
              </div>
            ) : (
              <div className="mt-3">
                <div className="flex items-center gap-2">
                  <select
                    aria-label="UTC Hour"
                    value={schedule.hourUtc}
                    onChange={(e) => handlePatch({ hourUtc: Number(e.target.value) })}
                    className="w-full rounded-md border border-slate-700 bg-[#0B111E] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-red-500 focus:outline-none"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')} UTC
                      </option>
                    ))}
                  </select>
                  <span className="font-mono text-slate-500">:</span>
                  <select
                    aria-label="UTC Minute"
                    value={schedule.minuteUtc}
                    onChange={(e) => handlePatch({ minuteUtc: Number(e.target.value) })}
                    className="w-full rounded-md border border-slate-700 bg-[#0B111E] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-red-500 focus:outline-none"
                  >
                    {[0, 15, 30, 45].map((m) => (
                      <option key={m} value={m}>
                        {String(m).padStart(2, '0')}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="mt-1.5 font-mono text-xs text-slate-400 tabular-nums">
                  Local time: {localEquivalent}
                </p>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300">
              Default YouTube Visibility
            </label>
            <div className="mt-2 grid grid-cols-3 gap-1 rounded-md bg-[#0B111E] p-1">
              {(['public', 'unlisted', 'private'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => handlePatch({ privacyStatus: mode })}
                  className={`rounded py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                    schedule.privacyStatus === mode
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-400">
              Applied automatically on daily YouTube uploads.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300">
              Neural Voiceover
            </label>
            <select
              aria-label="Neural Voiceover"
              value={schedule.voice}
              onChange={(e) => handlePatch({ voice: e.target.value })}
              className="mt-2 w-full rounded-md border border-slate-700 bg-[#0B111E] px-3 py-2 text-sm text-slate-100 focus:border-red-500 focus:outline-none"
            >
              {VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300">
              Stories Per 16:9 Video ({schedule.maxStories})
            </label>
            <input
              type="range"
              min={3}
              max={8}
              value={schedule.maxStories}
              onChange={(e) => handlePatch({ maxStories: Number(e.target.value) })}
              className="mt-3.5 w-full accent-red-600"
            />
            <div className="mt-1 flex justify-between font-mono text-xs text-slate-400 tabular-nums">
              <span>3 (~90s)</span>
              <span>5 (~180s)</span>
              <span>8 (~270s)</span>
            </div>
          </div>
        </div>

        <div className="mt-5 border-t border-slate-800 pt-5">
          <label className="block text-xs font-medium text-slate-300">
            Daily Publishing Format
          </label>
          <div className="mt-2 grid grid-cols-1 gap-1 rounded-md bg-[#0B111E] p-1 sm:grid-cols-3">
            {(
              [
                { id: 'landscape', label: '16:9 Video (1920x1080)' },
                { id: 'short', label: '9:16 Short (<60s)' },
                { id: 'both', label: 'Both Daily (16:9 + Short)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handlePatch({ dailyFormat: opt.id as DailyPublishFormat })}
                className={`rounded px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  schedule.dailyFormat === opt.id
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            9:16 Shorts automatically pack up to 3 top stories into a vertical under-60-second video.
          </p>
        </div>

        {/* Auto-Upload & Source Toggles */}
        <div className="mt-6 border-t border-slate-800 pt-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-200">
                Auto-upload rendered videos to YouTube
              </p>
              <p className="text-xs text-slate-400">
                Uses your stored OAuth offline refresh token so daily runs need zero interaction.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handlePatch({ autoUpload: !schedule.autoUpload })}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                schedule.autoUpload
                  ? 'bg-emerald-700 text-white hover:bg-emerald-600'
                  : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {schedule.autoUpload ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="mt-5 border-t border-slate-800 pt-5">
            <p className="text-xs font-medium text-slate-300">
              Active Free Developer News Sources
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {(
                [
                  { key: 'hackerNews', label: 'Hacker News' },
                  { key: 'devTo', label: 'DEV Community' },
                  { key: 'lobsters', label: 'Lobsters' },
                  { key: 'githubBlog', label: 'GitHub Changelog' },
                ] as const
              ).map((src) => {
                const active = schedule.sources[src.key];
                return (
                  <button
                    key={src.key}
                    type="button"
                    onClick={() =>
                      handlePatch({
                        sources: {
                          ...schedule.sources,
                          [src.key]: !active,
                        },
                      })
                    }
                    className={`flex items-center justify-between rounded-md border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-emerald-700/70 bg-emerald-950/40 text-emerald-200'
                        : 'border-slate-800 bg-[#0B111E] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{src.label}</span>
                    <span>{active ? 'On' : 'Off'}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Right Column: YouTube OAuth Offline Connection */}
      <section className="flex flex-col justify-between rounded-lg border border-slate-800 bg-[#11192A] p-6 lg:col-span-5">
        <div>
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <h2 className="text-base font-semibold text-slate-100">YouTube Channel Connection</h2>
            {youtube.connected ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                Connected
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400">
                <AlertCircle className="h-4 w-4" />
                Not Connected
              </span>
            )}
          </div>

          {youtube.connected ? (
            <div className="mt-5 space-y-5">
              <div className="flex items-center gap-4 border-b border-slate-800 pb-5">
                {youtube.channelThumbnail ? (
                  <img
                    src={youtube.channelThumbnail}
                    alt={youtube.channelTitle || 'YouTube channel'}
                    referrerPolicy="no-referrer"
                    className="h-14 w-14 rounded-full border border-slate-700 object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-full border border-slate-700 bg-slate-800 text-lg font-semibold text-slate-200">
                    {(youtube.channelTitle || 'Y').slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold text-slate-100">
                    {youtube.channelTitle}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-slate-400 tabular-nums">
                    {youtube.subscriberCount || '0'} subscribers · Offline refresh token stored
                  </p>
                </div>
              </div>

              <div className="space-y-2 text-xs text-slate-300">
                <p>
                  Your server holds a persistent Google OAuth offline refresh token for this
                  channel. Daily scheduled uploads run autonomously without browser sign-in.
                </p>
                <p className="font-mono text-slate-400 tabular-nums">
                  Channel ID: {youtube.channelId}
                </p>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onConnectYouTube}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Reconnect Channel
                </button>
                <button
                  type="button"
                  onClick={onDisconnectYouTube}
                  className="inline-flex items-center gap-1.5 rounded-md border border-red-900/60 bg-red-950/30 px-3 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-950/60 whitespace-nowrap shrink-0"
                >
                  <Unlink className="h-3.5 w-3.5" />
                  Disconnect
                </button>
              </div>
            </div>
          ) : youtube.configured ? (
            <div className="mt-5 space-y-5">
              <div className="space-y-2">
                <p className="text-sm font-medium text-emerald-400">
                  YouTube OAuth credentials detected on server
                </p>
                <p className="text-sm text-slate-300">
                  Authorize your YouTube channel once with offline permissions so the daily
                  scheduler can upload videos automatically without user input.
                </p>
              </div>

              <button
                type="button"
                onClick={onConnectYouTube}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-red-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-red-500 whitespace-nowrap"
              >
                <KeyRound className="h-4 w-4" />
                Connect YouTube Channel (Offline Access)
              </button>

              <div className="space-y-2 border-t border-slate-800 pt-4 text-xs text-slate-400">
                <p className="font-medium text-slate-300">
                  Signed in with a different Google account and saw 403 on redirect?
                </p>
                <p>
                  Copy the full URL from the popup&apos;s address bar (containing{' '}
                  <code className="font-mono text-slate-300">?state=...&amp;code=...</code>) and
                  paste it here to finish connecting:
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={pastedUrl}
                    onChange={(e) => setPastedUrl(e.target.value)}
                    placeholder="https://.../auth/callback?state=...&code=..."
                    className="min-w-0 flex-1 rounded-md border border-slate-700 bg-[#0B111E] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-red-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!pastedUrl.trim() || exchanging}
                    onClick={async () => {
                      setExchanging(true);
                      try {
                        await onExchangeCallbackUrl(pastedUrl);
                        setPastedUrl('');
                      } catch {
                        // Error banner handled by parent
                      } finally {
                        setExchanging(false);
                      }
                    }}
                    className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {exchanging ? 'Connecting...' : 'Complete'}
                  </button>
                </div>
              </div>

              <div className="space-y-2 border-t border-slate-800 pt-4 text-xs text-slate-400">
                <p>Authorized Redirect URI configured in Google Cloud Console:</p>
                <div className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-[#0B111E] px-3 py-2">
                  <code className="truncate font-mono text-xs text-slate-200">
                    {youtube.redirectUri}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyUri}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap shrink-0"
                  >
                    {copiedUri ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedUri ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              <p className="text-sm text-slate-300">
                Connect your YouTube channel once with offline permissions so the daily scheduler can
                upload videos automatically without user input.
              </p>

              <div className="space-y-2.5 border-y border-slate-800 py-4 text-xs text-slate-300">
                <p className="font-medium text-slate-200">One-Time Free Google Cloud Setup:</p>
                <ol className="list-decimal space-y-1.5 pl-4 text-slate-400">
                  <li>
                    Enable <span className="text-slate-200">YouTube Data API v3</span> (free quota:
                    10,000 units/day) in{' '}
                    <a
                      href="https://console.cloud.google.com/apis/credentials"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-red-400 underline hover:text-red-300"
                    >
                      Google Cloud Credentials
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    .
                  </li>
                  <li>
                    Create an <span className="text-slate-200">OAuth 2.0 Web Application</span>{' '}
                    client and add this exact Authorized Redirect URI:
                  </li>
                </ol>

                <div className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-[#0B111E] px-3 py-2">
                  <code className="truncate font-mono text-xs text-slate-200">
                    {youtube.redirectUri}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyUri}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap shrink-0"
                  >
                    {copiedUri ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedUri ? 'Copied' : 'Copy'}
                  </button>
                </div>

                <p className="text-slate-400">
                  3. Add <code className="font-mono text-slate-200">YOUTUBE_CLIENT_ID</code> and{' '}
                  <code className="font-mono text-slate-200">YOUTUBE_CLIENT_SECRET</code> in AI
                  Studio <span className="text-slate-200">Settings &gt; Secrets</span>, then connect
                  below.
                </p>
              </div>

              <button
                type="button"
                disabled
                className="w-full rounded-md bg-red-600 px-4 py-2.5 text-sm font-medium text-white opacity-50 cursor-not-allowed whitespace-nowrap"
              >
                Waiting for YOUTUBE_CLIENT_ID &amp; YOUTUBE_CLIENT_SECRET
              </button>
            </div>
          )}
        </div>

        <div className="mt-6 border-t border-slate-800 pt-4 text-xs text-slate-400">
          OAuth tokens stay strictly on the server and are never exposed to client storage.
        </div>
      </section>
    </div>
  );
}
