import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Play,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Episode } from '../types';

interface EpisodeQueuePanelProps {
  episodes: Episode[];
  youtubeConnected: boolean;
  onSelectEpisode: (episodeId: string) => void;
  onUploadEpisode: (episodeId: string) => Promise<void>;
  onDeleteEpisode: (episodeId: string) => Promise<void>;
  onGenerateNow: () => void;
  onGenerateShort: () => void;
  isPipelineRunning: boolean;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function EpisodeQueuePanel({
  episodes,
  youtubeConnected,
  onSelectEpisode,
  onUploadEpisode,
  onDeleteEpisode,
  onGenerateNow,
  onGenerateShort,
  isPipelineRunning,
}: EpisodeQueuePanelProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleUpload = async (id: string) => {
    setBusyId(id);
    try {
      await onUploadEpisode(id);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await onDeleteEpisode(id);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-[#11192A] p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Rendered Episodes & YouTube Upload Log
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            All rendered 1080p MP4 videos and their automated YouTube publication records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onGenerateShort}
            disabled={isPipelineRunning}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Smartphone className="h-3.5 w-3.5 text-red-400" />
            Generate 9:16 Short
          </button>
          <button
            type="button"
            onClick={onGenerateNow}
            disabled={isPipelineRunning}
            className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-red-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5" />
            {isPipelineRunning ? 'Pipeline Running...' : 'Generate 16:9 Episode'}
          </button>
        </div>
      </div>

      {episodes.length === 0 ? (
        <div className="mt-6 flex flex-col items-center justify-center rounded-md border border-slate-800 bg-[#0B111E] py-14 text-center">
          <p className="text-sm font-medium text-slate-200">No episodes rendered yet</p>
          <p className="mt-1 max-w-md text-xs text-slate-400">
            Click Generate New Episode or wait for the daily UTC schedule to produce your first
            1080p developer news briefing.
          </p>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-3 pr-4 font-medium">Episode</th>
                <th className="py-3 px-3 font-medium">Date & Trigger</th>
                <th className="py-3 px-3 font-medium text-right">Duration</th>
                <th className="py-3 px-3 font-medium">YouTube Status</th>
                <th className="py-3 pl-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {episodes.map((ep) => (
                <tr key={ep.id} className="transition-colors hover:bg-slate-900/40">
                  <td className="py-3.5 pr-4">
                    <button
                      type="button"
                      onClick={() => onSelectEpisode(ep.id)}
                      className="text-left font-medium text-slate-100 hover:text-red-400 transition-colors"
                    >
                      {ep.title}
                    </button>
                    <p className="mt-0.5 text-slate-400">
                      {ep.stories.length} stories · {ep.format === 'short' ? '9:16 Short' : '16:9'} ·{' '}
                      {ep.ttsEngine}
                    </p>
                  </td>
                  <td className="py-3.5 px-3 font-mono text-slate-300 tabular-nums whitespace-nowrap">
                    {ep.dateStr} · {ep.trigger}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                    {formatDuration(ep.durationSec)}
                  </td>
                  <td className="py-3.5 px-3 whitespace-nowrap">
                    {ep.uploadStatus === 'uploaded' && (
                      <span className="inline-flex items-center gap-1.5 text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Uploaded
                      </span>
                    )}
                    {(ep.uploadStatus === 'failed' || ep.status === 'failed') && (
                      <span
                        className="inline-flex items-center gap-1.5 text-red-400"
                        title={ep.uploadError || ep.errorMessage}
                      >
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Failed
                      </span>
                    )}
                    {ep.status !== 'failed' &&
                      (ep.uploadStatus === 'pending' ||
                        ep.uploadStatus === 'skipped' ||
                        ep.uploadStatus === 'uploading') && (
                        <span className="inline-flex items-center gap-1.5 text-amber-400">
                          <Clock className="h-3.5 w-3.5" />
                          {ep.uploadStatus === 'uploading' ? 'Uploading...' : 'Local Only'}
                        </span>
                      )}
                  </td>
                  <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectEpisode(ep.id)}
                        className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
                      >
                        Watch
                      </button>

                      {ep.videoFilename && (
                        <a
                          href={`/api/media/${encodeURIComponent(ep.videoFilename)}`}
                          download={ep.videoFilename}
                          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
                        >
                          <Download className="h-3 w-3" />
                          MP4
                        </a>
                      )}

                      {ep.youtubeUrl ? (
                        <a
                          href={ep.youtubeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-white hover:bg-emerald-600"
                        >
                          <ExternalLink className="h-3 w-3" />
                          YouTube
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleUpload(ep.id)}
                          disabled={!youtubeConnected || busyId === ep.id || !ep.videoFilename}
                          className="inline-flex items-center gap-1 rounded bg-red-600 px-2.5 py-1 text-white hover:bg-red-500 disabled:opacity-50"
                        >
                          <Upload className="h-3 w-3" />
                          Upload
                        </button>
                      )}

                      {confirmDeleteId === ep.id ? (
                        <button
                          type="button"
                          onClick={() => handleDelete(ep.id)}
                          disabled={busyId === ep.id}
                          className="rounded bg-red-700 px-2.5 py-1 font-medium text-white hover:bg-red-600"
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(ep.id)}
                          aria-label={`Delete ${ep.title}`}
                          className="rounded border border-slate-800 p-1.5 text-slate-400 hover:border-red-900 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
