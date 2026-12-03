import { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Film,
  Play,
  Smartphone,
  Upload,
  AlertTriangle,
  Clock,
} from 'lucide-react';
import type { Episode } from '../types';

interface VideoPreviewPlayerProps {
  episode: Episode | null;
  isPipelineRunning: boolean;
  youtubeConnected: boolean;
  onGenerateNow: () => void;
  onGenerateShort: () => void;
  onUploadEpisode: (id: string) => Promise<void>;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function VideoPreviewPlayer({
  episode,
  isPipelineRunning,
  youtubeConnected,
  onGenerateNow,
  onGenerateShort,
  onUploadEpisode,
}: VideoPreviewPlayerProps) {
  const [detailTab, setDetailTab] = useState<'segments' | 'metadata'>('segments');
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  const handleManualUpload = async () => {
    if (!episode) return;
    setUploadingId(episode.id);
    try {
      await onUploadEpisode(episode.id);
    } finally {
      setUploadingId(null);
    }
  };

  if (!episode) {
    return (
      <div className="flex h-full flex-col justify-between rounded-lg border border-slate-800 bg-[#11192A] p-6">
        <div>
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <h2 className="text-base font-semibold text-slate-100">Active Broadcast Master</h2>
            <span className="font-mono text-xs text-slate-400 tabular-nums">16:9 &amp; 9:16 MP4</span>
          </div>

          <div className="mt-6 flex aspect-video w-full flex-col items-center justify-center rounded-md border border-slate-800 bg-[#090E1A] px-6 text-center">
            <Film className="mb-3 h-9 w-9 text-slate-500" />
            <p className="text-base font-medium text-slate-200">No rendered episode yet</p>
            <p className="mt-1.5 max-w-md text-sm text-slate-400">
              Generate your first developer news video (16:9 widescreen or 9:16 vertical Short)
              using public feeds, neural voiceover, and local FFmpeg rendering.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={onGenerateNow}
                disabled={isPipelineRunning}
                className="inline-flex items-center gap-2 rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Play className="h-4 w-4" />
                {isPipelineRunning ? 'Rendering...' : 'Generate 16:9 Episode'}
              </button>
              <button
                type="button"
                onClick={onGenerateShort}
                disabled={isPipelineRunning}
                className="inline-flex items-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-100 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Smartphone className="h-4 w-4 text-red-400" />
                Generate 9:16 Short
              </button>
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-800 pt-4 text-xs text-slate-400">
          <span>Hacker News · DEV.to · Lobsters · GitHub Changelog</span>
        </div>
      </div>
    );
  }

  const videoSrc = episode.videoFilename ? `/api/media/${encodeURIComponent(episode.videoFilename)}` : '';
  const posterSrc = episode.thumbnailFilename
    ? `/api/media/${encodeURIComponent(episode.thumbnailFilename)}`
    : undefined;

  return (
    <div className="flex h-full flex-col justify-between rounded-lg border border-slate-800 bg-[#11192A] p-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="min-w-0">
            <p className="text-xs text-slate-400">
              <span>{episode.dateStr}</span>
              <span aria-hidden="true"> · </span>
              <span>{episode.format === 'short' ? '9:16 Short' : '16:9 Video'}</span>
              <span aria-hidden="true"> · </span>
              <span>{episode.trigger === 'scheduled' ? 'Daily Autonomous Run' : 'Manual Run'}</span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">{formatDuration(episode.durationSec)}</span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">{formatBytes(episode.fileSizeBytes)}</span>
            </p>
            <h2 className="mt-1 truncate text-lg font-semibold text-slate-100">{episode.title}</h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {episode.videoFilename && (
              <a
                href={videoSrc}
                download={episode.videoFilename}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Download MP4
              </a>
            )}
            {episode.youtubeUrl ? (
              <a
                href={episode.youtubeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-600 whitespace-nowrap shrink-0"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                View on YouTube
              </a>
            ) : (
              <button
                type="button"
                onClick={handleManualUpload}
                disabled={!youtubeConnected || uploadingId === episode.id || !episode.videoFilename}
                className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                title={
                  youtubeConnected
                    ? 'Upload this episode to your connected YouTube channel'
                    : 'Connect your YouTube channel in Schedule & Auth first'
                }
              >
                <Upload className="h-3.5 w-3.5" />
                {uploadingId === episode.id ? 'Uploading...' : 'Upload to YouTube'}
              </button>
            )}
          </div>
        </div>

        {/* Real HTML5 Video Player */}
        <div className="mt-4 overflow-hidden rounded-md border border-slate-800 bg-black">
          {videoSrc ? (
            episode.format === 'short' ? (
              <div className="flex justify-center bg-[#060911] py-2">
                <video
                  key={videoSrc}
                  controls
                  preload="metadata"
                  poster={posterSrc}
                  className="aspect-[9/16] max-h-[500px] w-auto rounded"
                >
                  <source src={videoSrc} type="video/mp4" />
                </video>
              </div>
            ) : (
              <video
                key={videoSrc}
                controls
                preload="metadata"
                poster={posterSrc}
                className="aspect-video w-full"
              >
                <source src={videoSrc} type="video/mp4" />
              </video>
            )
          ) : (
            <div className="flex aspect-video w-full items-center justify-center px-6 text-center text-sm text-slate-400">
              {episode.status === 'failed'
                ? episode.errorMessage || 'Episode rendering failed.'
                : 'Video file rendering...'}
            </div>
          )}
        </div>

        {/* Upload status line (explicit icon + text, never color-only) */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            {episode.uploadStatus === 'uploaded' && (
              <span className="inline-flex items-center gap-1.5 text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                Uploaded to YouTube ({episode.privacyStatus})
              </span>
            )}
            {episode.uploadStatus === 'failed' && (
              <span className="inline-flex items-center gap-1.5 text-red-400">
                <AlertTriangle className="h-4 w-4" />
                Upload failed: {episode.uploadError}
              </span>
            )}
            {(episode.uploadStatus === 'skipped' || episode.uploadStatus === 'pending') && (
              <span className="inline-flex items-center gap-1.5 text-amber-400">
                <Clock className="h-4 w-4" />
                {episode.uploadError || 'Saved locally — ready for YouTube upload'}
              </span>
            )}
          </div>
          <span className="font-mono text-slate-400 tabular-nums">
            TTS: {episode.ttsEngine} · Script: {episode.scriptEngine}
          </span>
        </div>

        {/* Detail Tabs */}
        <div className="mt-5 border-t border-slate-800 pt-4">
          <div className="flex items-center gap-1 rounded-md bg-[#0B111E] p-1 w-fit">
            <button
              type="button"
              onClick={() => setDetailTab('segments')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                detailTab === 'segments'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Slide Segments ({episode.segments.length})
            </button>
            <button
              type="button"
              onClick={() => setDetailTab('metadata')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                detailTab === 'metadata'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              YouTube Description & Tags
            </button>
          </div>

          {detailTab === 'segments' ? (
            <div className="mt-3 max-h-56 divide-y divide-slate-800/80 overflow-y-auto pr-1">
              {episode.segments.map((seg) => (
                <div key={seg.index} className="py-2.5 first:pt-1 last:pb-1">
                  <div className="flex items-center justify-between gap-4 text-xs text-slate-400">
                    <span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        {String(seg.index + 1).padStart(2, '0')}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>{seg.sourceLabel}</span>
                      {seg.domain !== 'devcast.daily' && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{seg.domain}</span>
                        </>
                      )}
                    </span>
                    <span className="font-mono tabular-nums">
                      {seg.durationSec ? `${seg.durationSec.toFixed(1)}s` : ''}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm font-medium text-slate-200">{seg.headline}</p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">
                    {seg.narrationText}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-3 space-y-3 text-xs">
              <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap rounded-md border border-slate-800 bg-[#0B111E] p-3 font-mono text-slate-300">
                {episode.description}
              </pre>
              <p className="text-slate-400">
                Tags: <span className="font-mono text-slate-300">{episode.tags.join(', ')}</span>
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
