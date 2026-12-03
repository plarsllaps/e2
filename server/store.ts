import fs from 'fs';
import path from 'path';
import type { Episode, ScheduleConfig, StoreData, YouTubeTokenRecord } from './types.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const VIDEOS_DIR = path.resolve(DATA_DIR, 'videos');
export const TMP_DIR = path.resolve(DATA_DIR, 'tmp');
const STORE_PATH = path.resolve(DATA_DIR, 'store.json');

const DEFAULT_SCHEDULE: ScheduleConfig = {
  enabled: true,
  scheduleMode: 'peak_youtube',
  peakSlot: 'auto',
  hourUtc: 19,
  minuteUtc: 0,
  privacyStatus: 'public',
  autoUpload: true,
  voice: 'en-US-AndrewNeural',
  maxStories: 5,
  sources: {
    hackerNews: true,
    devTo: true,
    lobsters: true,
    githubBlog: true,
  },
  lastRunDateUtc: null,
  lastRunAt: null,
};

function ensureDirectories() {
  for (const dir of [DATA_DIR, VIDEOS_DIR, TMP_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function resolveSafeVideoPath(filename: string): string | null {
  const sanitized = path.basename(filename);
  if (!sanitized || sanitized !== filename) return null;
  const resolved = path.resolve(VIDEOS_DIR, sanitized);
  if (!resolved.startsWith(VIDEOS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function createInitialStore(): StoreData {
  return {
    schedule: { ...DEFAULT_SCHEDULE },
    youtubeTokens: null,
    episodes: [],
    newsCache: {
      fetchedAt: null,
      items: [],
    },
  };
}

let cachedStore: StoreData | null = null;

export function loadStore(): StoreData {
  ensureDirectories();
  if (cachedStore) {
    return cachedStore;
  }
  if (!fs.existsSync(STORE_PATH)) {
    cachedStore = createInitialStore();
    saveStore(cachedStore);
    return cachedStore;
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    cachedStore = {
      schedule: {
        ...DEFAULT_SCHEDULE,
        ...(parsed.schedule ?? {}),
        sources: {
          ...DEFAULT_SCHEDULE.sources,
          ...(parsed.schedule?.sources ?? {}),
        },
      },
      youtubeTokens: parsed.youtubeTokens ?? null,
      episodes: Array.isArray(parsed.episodes) ? parsed.episodes : [],
      newsCache: {
        fetchedAt: parsed.newsCache?.fetchedAt ?? null,
        items: Array.isArray(parsed.newsCache?.items) ? parsed.newsCache.items : [],
      },
    };
  } catch {
    cachedStore = createInitialStore();
  }
  return cachedStore;
}

export function saveStore(data: StoreData): void {
  ensureDirectories();
  cachedStore = data;
  const tmpFile = `${STORE_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, STORE_PATH);
}

export function updateSchedule(partial: Partial<ScheduleConfig>): ScheduleConfig {
  const store = loadStore();
  store.schedule = {
    ...store.schedule,
    ...partial,
    sources: {
      ...store.schedule.sources,
      ...(partial.sources ?? {}),
    },
  };
  saveStore(store);
  return store.schedule;
}

export function setYouTubeTokens(tokens: YouTubeTokenRecord | null): void {
  const store = loadStore();
  store.youtubeTokens = tokens;
  saveStore(store);
}

export function upsertEpisode(episode: Episode): void {
  const store = loadStore();
  const idx = store.episodes.findIndex((e) => e.id === episode.id);
  if (idx >= 0) {
    store.episodes[idx] = episode;
  } else {
    store.episodes.unshift(episode);
  }
  // Keep latest 50 episodes in metadata index
  if (store.episodes.length > 50) {
    store.episodes = store.episodes.slice(0, 50);
  }
  saveStore(store);
}

export function deleteEpisodeRecord(id: string): boolean {
  const store = loadStore();
  const target = store.episodes.find((e) => e.id === id);
  if (!target) return false;
  if (target.videoFilename) {
    const videoPath = resolveSafeVideoPath(target.videoFilename);
    if (videoPath && fs.existsSync(videoPath)) {
      fs.unlinkSync(videoPath);
    }
  }
  if (target.thumbnailFilename) {
    const thumbPath = resolveSafeVideoPath(target.thumbnailFilename);
    if (thumbPath && fs.existsSync(thumbPath)) {
      fs.unlinkSync(thumbPath);
    }
  }
  store.episodes = store.episodes.filter((e) => e.id !== id);
  saveStore(store);
  return true;
}
