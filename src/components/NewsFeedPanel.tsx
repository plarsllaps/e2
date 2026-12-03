import { useMemo, useState } from 'react';
import { ExternalLink, RefreshCw, Search, Play, Smartphone } from 'lucide-react';
import type { NewsItem, NewsSourceId, VideoFormat } from '../types';

interface NewsFeedPanelProps {
  items: NewsItem[];
  fetchedAt: string | null;
  maxStories: number;
  isRefreshing: boolean;
  isPipelineRunning: boolean;
  onRefreshNews: () => Promise<void>;
  onGenerateFromSelection: (storyIds: string[], format: VideoFormat) => Promise<void>;
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function NewsFeedPanel({
  items,
  fetchedAt,
  maxStories,
  isRefreshing,
  isPipelineRunning,
  onRefreshNews,
  onGenerateFromSelection,
}: NewsFeedPanelProps) {
  const [sourceFilter, setSourceFilter] = useState<'all' | NewsSourceId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (sourceFilter !== 'all' && item.source !== sourceFilter) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.domain.toLowerCase().includes(q) &&
        !item.sourceLabel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, sourceFilter, searchQuery]);

  const activeSelectedIds = useMemo(() => {
    const validIds = new Set(items.map((item) => item.id));
    return selectedIds.filter((id) => validIds.has(id));
  }, [items, selectedIds]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const validIds = new Set(items.map((item) => item.id));
      const clean = prev.filter((item) => validIds.has(item));
      return clean.includes(id)
        ? clean.filter((item) => item !== id)
        : clean.length < 8
          ? [...clean, id]
          : clean;
    });
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-[#11192A] p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Zero-Cost Developer News Aggregator
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            <span>Public developer feeds</span>
            {fetchedAt && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="font-mono tabular-nums">
                  Updated {new Date(fetchedAt).toLocaleTimeString()}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onRefreshNews}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            {isRefreshing ? 'Fetching Feeds...' : 'Refresh Feeds'}
          </button>

          <button
            type="button"
            onClick={() => onGenerateFromSelection(activeSelectedIds, 'short')}
            disabled={isPipelineRunning || activeSelectedIds.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            title="Uses up to top 3 selected stories for a sub-60s 9:16 vertical Short"
          >
            <Smartphone className="h-3.5 w-3.5 text-red-400" />
            9:16 Short ({Math.min(3, activeSelectedIds.length)})
          </button>

          <button
            type="button"
            onClick={() => onGenerateFromSelection(activeSelectedIds, 'landscape')}
            disabled={isPipelineRunning || activeSelectedIds.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5" />
            16:9 Video ({activeSelectedIds.length})
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-[#0B111E] p-1">
          {(
            [
              { id: 'all', label: 'All Sources' },
              { id: 'hackerNews', label: 'Hacker News' },
              { id: 'devTo', label: 'DEV Community' },
              { id: 'lobsters', label: 'Lobsters' },
              { id: 'githubBlog', label: 'GitHub Changelog' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSourceFilter(tab.id)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                sourceFilter === tab.id
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter headlines or domains..."
            className="w-full rounded-md border border-slate-800 bg-[#0B111E] py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-red-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Story List */}
      {filteredItems.length === 0 ? (
        <div className="mt-6 flex flex-col items-center justify-center rounded-md border border-slate-800 bg-[#0B111E] py-12 text-center">
          <p className="text-sm font-medium text-slate-200">
            {items.length === 0 ? 'No developer stories cached yet' : 'No stories match this filter'}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Click Refresh Feeds to pull the latest trending stories from free public APIs.
          </p>
          <button
            type="button"
            onClick={onRefreshNews}
            disabled={isRefreshing}
            className="mt-4 rounded-md bg-slate-800 px-4 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700"
          >
            Fetch Developer News
          </button>
        </div>
      ) : (
        <div className="mt-4 divide-y divide-slate-800/80">
          {filteredItems.map((item, idx) => {
            const isSelected = activeSelectedIds.includes(item.id);
            const isAutoPick = activeSelectedIds.length === 0 && idx < maxStories;
            return (
              <div
                key={`${item.id}-${idx}`}
                className="flex items-start justify-between gap-4 py-3.5 transition-colors hover:bg-slate-900/40"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleSelect(item.id)}
                    aria-label={`Select ${item.title}`}
                    className="mt-1 h-4 w-4 rounded border-slate-700 bg-[#0B111E] accent-red-600"
                  />
                  <div className="min-w-0">
                    <p className="text-xs text-slate-400">
                      <span className="font-mono text-slate-300 tabular-nums">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.sourceLabel}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.domain}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono tabular-nums">{item.score} pts</span>
                      {isAutoPick && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="text-emerald-400">Queued for next auto run</span>
                        </>
                      )}
                    </p>
                    <h3 className="mt-1 text-sm font-medium text-slate-100">{item.title}</h3>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-400">{item.summary}</p>
                  </div>
                </div>

                {isSafeHttpUrl(item.url) && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    Source
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
