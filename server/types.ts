export type NewsSourceId = 'hackerNews' | 'devTo' | 'lobsters' | 'githubBlog';

export interface NewsItem {
  id: string;
  source: NewsSourceId;
  sourceLabel: string;
  title: string;
  url: string;
  domain: string;
  summary: string;
  score: number;
  commentsCount: number;
  publishedAt: string;
  tags: string[];
}

export interface ScriptSegment {
  index: number;
  kind: 'intro' | 'story' | 'outro';
  storyId?: string;
  sourceLabel: string;
  domain: string;
  headline: string;
  bullets: string[];
  narrationText: string;
  tag: string;
  durationSec?: number;
}

export type VideoFormat = 'landscape' | 'short';
export type DailyPublishFormat = 'landscape' | 'short' | 'both';

export interface EpisodeScript {
  format: VideoFormat;
  youtubeTitle: string;
  youtubeDescription: string;
  tags: string[];
  generatedBy: 'gemini-4-hydrogen' | 'local-zero-cost-engine';
  segments: ScriptSegment[];
}

export type EpisodeStatus =
  | 'rendering'
  | 'rendered'
  | 'uploading'
  | 'uploaded'
  | 'failed';

export type UploadStatus =
  | 'pending'
  | 'uploading'
  | 'uploaded'
  | 'skipped'
  | 'failed';

export interface Episode {
  id: string;
  dateStr: string;
  trigger: 'scheduled' | 'manual';
  format?: VideoFormat;
  title: string;
  description: string;
  tags: string[];
  status: EpisodeStatus;
  uploadStatus: UploadStatus;
  uploadError?: string;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  privacyStatus: 'public' | 'unlisted' | 'private';
  videoFilename?: string;
  thumbnailFilename?: string;
  durationSec: number;
  fileSizeBytes: number;
  ttsEngine: 'msedge-neural' | 'flite-local';
  scriptEngine: 'gemini-4-hydrogen' | 'local-zero-cost-engine';
  costUsd: number;
  stories: NewsItem[];
  segments: ScriptSegment[];
  createdAt: string;
  uploadedAt?: string;
  errorMessage?: string;
}

export type ScheduleMode = 'peak_youtube' | 'custom';
export type PeakYouTubeSlot = 'auto' | 'us_evening' | 'eu_us_overlap';

export interface ScheduleConfig {
  enabled: boolean;
  scheduleMode: ScheduleMode;
  peakSlot: PeakYouTubeSlot;
  dailyFormat: DailyPublishFormat;
  hourUtc: number;
  minuteUtc: number;
  privacyStatus: 'public' | 'unlisted' | 'private';
  autoUpload: boolean;
  voice: string;
  maxStories: number;
  sources: {
    hackerNews: boolean;
    devTo: boolean;
    lobsters: boolean;
    githubBlog: boolean;
  };
  lastRunDateUtc: string | null;
  lastRunAt: string | null;
}

export interface YouTubeTokenRecord {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  channelId: string;
  channelTitle: string;
  channelThumbnail: string;
  subscriberCount: string;
  connectedAt: string;
}

export interface PublicYouTubeStatus {
  configured: boolean;
  connected: boolean;
  hasRefreshToken: boolean;
  channelId?: string;
  channelTitle?: string;
  channelThumbnail?: string;
  subscriberCount?: string;
  connectedAt?: string;
  tokenExpiresAt?: number;
  redirectUri: string;
}

export interface PipelineProgress {
  running: boolean;
  trigger?: 'scheduled' | 'manual';
  format?: VideoFormat;
  stage: 'idle' | 'fetching_news' | 'writing_script' | 'synthesizing_audio' | 'rendering_video' | 'uploading_youtube' | 'completed' | 'failed';
  progressPct: number;
  message: string;
  startedAt?: string;
  episodeId?: string;
  error?: string;
}

export interface StoreData {
  schedule: ScheduleConfig;
  youtubeTokens: YouTubeTokenRecord | null;
  episodes: Episode[];
  newsCache: {
    fetchedAt: string | null;
    items: NewsItem[];
  };
}
