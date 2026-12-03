import type { NewsItem, ScheduleConfig } from './types.ts';

function safeHttpUrl(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'news.ycombinator.com';
  }
}

function stripHtmlAndEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchHackerNews(): Promise<NewsItem[]> {
  try {
    const idsRes = await fetch('https://hacker-news.firebaseio.com/v0/topstories.json', {
      signal: AbortSignal.timeout(8000),
    });
    if (!idsRes.ok) return [];
    const ids = ((await idsRes.json()) as number[]).slice(0, 22);

    const items = await Promise.all(
      ids.map(async (id) => {
        try {
          const r = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {
            signal: AbortSignal.timeout(6000),
          });
          if (!r.ok) return null;
          return (await r.json()) as {
            id: number;
            type?: string;
            title?: string;
            url?: string;
            text?: string;
            score?: number;
            descendants?: number;
            time?: number;
          };
        } catch {
          return null;
        }
      }),
    );

    const results: NewsItem[] = [];
    for (const item of items) {
      if (!item || item.type !== 'story' || !item.title) continue;
      if ((item.score ?? 0) < 25) continue;
      const validUrl =
        safeHttpUrl(item.url) ?? `https://news.ycombinator.com/item?id=${item.id}`;
      const cleanSummary = item.text
        ? stripHtmlAndEntities(item.text).slice(0, 260)
        : `Trending engineering discussion on Hacker News with ${item.score ?? 0} points and ${item.descendants ?? 0} comments.`;

      results.push({
        id: `hn-${item.id}`,
        source: 'hackerNews',
        sourceLabel: 'Hacker News',
        title: stripHtmlAndEntities(item.title),
        url: validUrl,
        domain: extractDomain(validUrl),
        summary: cleanSummary,
        score: item.score ?? 0,
        commentsCount: item.descendants ?? 0,
        publishedAt: new Date((item.time ?? Date.now() / 1000) * 1000).toISOString(),
        tags: ['engineering', 'hacker-news'],
      });
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchDevTo(): Promise<NewsItem[]> {
  try {
    const res = await fetch('https://dev.to/api/articles?top=1&per_page=12', {
      headers: { Accept: 'application/json', 'User-Agent': 'DevCastDaily/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const articles = (await res.json()) as Array<{
      id: number;
      title?: string;
      url?: string;
      description?: string;
      positive_reactions_count?: number;
      comments_count?: number;
      published_timestamp?: string;
      tag_list?: string[];
    }>;

    const results: NewsItem[] = [];
    for (const art of articles) {
      if (!art.title) continue;
      const validUrl = safeHttpUrl(art.url);
      if (!validUrl) continue;
      results.push({
        id: `devto-${art.id}`,
        source: 'devTo',
        sourceLabel: 'DEV Community',
        title: stripHtmlAndEntities(art.title),
        url: validUrl,
        domain: extractDomain(validUrl),
        summary: stripHtmlAndEntities(
          art.description || 'Featured developer article from DEV Community.',
        ).slice(0, 260),
        score: (art.positive_reactions_count ?? 0) * 2,
        commentsCount: art.comments_count ?? 0,
        publishedAt: art.published_timestamp || new Date().toISOString(),
        tags: Array.isArray(art.tag_list) ? art.tag_list.slice(0, 4) : ['dev'],
      });
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchLobsters(): Promise<NewsItem[]> {
  try {
    const res = await fetch('https://lobste.rs/hottest.json', {
      headers: { Accept: 'application/json', 'User-Agent': 'DevCastDaily/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const items = (await res.json()) as Array<{
      short_id: string;
      title?: string;
      url?: string;
      comments_url?: string;
      score?: number;
      comment_count?: number;
      created_at?: string;
      tags?: string[];
    }>;

    const results: NewsItem[] = [];
    for (const item of items.slice(0, 12)) {
      if (!item.title) continue;
      const validUrl = safeHttpUrl(item.url) ?? safeHttpUrl(item.comments_url);
      if (!validUrl) continue;
      results.push({
        id: `lobsters-${item.short_id}`,
        source: 'lobsters',
        sourceLabel: 'Lobsters',
        title: stripHtmlAndEntities(item.title),
        url: validUrl,
        domain: extractDomain(validUrl),
        summary: `Popular systems & software engineering link on Lobsters (${item.score ?? 0} votes, ${item.comment_count ?? 0} comments).`,
        score: (item.score ?? 0) * 3,
        commentsCount: item.comment_count ?? 0,
        publishedAt: item.created_at || new Date().toISOString(),
        tags: Array.isArray(item.tags) ? item.tags.slice(0, 4) : ['systems'],
      });
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchGitHubChangelog(): Promise<NewsItem[]> {
  try {
    const res = await fetch('https://github.blog/changelog/feed/', {
      headers: { 'User-Agent': 'DevCastDaily/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
    const results: NewsItem[] = [];

    for (const block of itemMatches.slice(0, 8)) {
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
      const descMatch = block.match(/<description>([\s\S]*?)<\/description>/);
      const pubMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);

      const title = titleMatch ? stripHtmlAndEntities(titleMatch[1]) : '';
      const validUrl = safeHttpUrl(linkMatch ? stripHtmlAndEntities(linkMatch[1]) : '');
      if (!title || !validUrl) continue;

      const summary = descMatch
        ? stripHtmlAndEntities(descMatch[1]).slice(0, 260)
        : 'Official developer platform update from GitHub Changelog.';

      results.push({
        id: `gh-${Buffer.from(validUrl).toString('base64url').slice(0, 14)}`,
        source: 'githubBlog',
        sourceLabel: 'GitHub Changelog',
        title,
        url: validUrl,
        domain: 'github.blog',
        summary,
        score: 90,
        commentsCount: 0,
        publishedAt: pubMatch ? new Date(pubMatch[1]).toISOString() : new Date().toISOString(),
        tags: ['github', 'devtools'],
      });
    }
    return results;
  } catch {
    return [];
  }
}

export async function fetchDevNews(sources: ScheduleConfig['sources']): Promise<NewsItem[]> {
  const jobs: Promise<NewsItem[]>[] = [];
  if (sources.hackerNews) jobs.push(fetchHackerNews());
  if (sources.devTo) jobs.push(fetchDevTo());
  if (sources.lobsters) jobs.push(fetchLobsters());
  if (sources.githubBlog) jobs.push(fetchGitHubChangelog());

  if (jobs.length === 0) {
    jobs.push(fetchHackerNews());
  }

  const batches = await Promise.all(jobs);
  const combined = batches.flat();

  // Deduplicate by normalized URL or normalized title prefix
  const seen = new Set<string>();
  const deduped: NewsItem[] = [];
  for (const item of combined) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 48);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  // Sort by combined engagement + recency boost
  deduped.sort((a, b) => {
    const ageHoursA = Math.max(1, (Date.now() - Date.parse(a.publishedAt)) / 3600000);
    const ageHoursB = Math.max(1, (Date.now() - Date.parse(b.publishedAt)) / 3600000);
    const rankA = (a.score + a.commentsCount * 1.5) / Math.pow(ageHoursA + 2, 0.45);
    const rankB = (b.score + b.commentsCount * 1.5) / Math.pow(ageHoursB + 2, 0.45);
    return rankB - rankA;
  });

  return deduped.slice(0, 24);
}
