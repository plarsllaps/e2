import crypto from 'crypto';
import type { NewsItem, ScheduleConfig } from './types.ts';

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === 'localhost' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal' ||
    h === '::1' ||
    h === '[::1]'
  ) {
    return true;
  }
  const ipv4Match = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  return false;
}

function safeHttpUrl(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      !isBlockedHostname(parsed.hostname)
    ) {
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
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;|&#x22;|&ldquo;|&rdquo;/g, '"')
    .replace(/&#39;|&#x27;|&apos;|&#8217;|&#8216;|&rsquo;|&lsquo;/g, "'")
    .replace(/&#x2F;|&#47;/gi, '/')
    .replace(/&mdash;|&#8212;|&ndash;|&#8211;/g, ' - ')
    .replace(/&hellip;|&#8230;/g, '...')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/(^|\s)>\s+/g, '$1')
    .replace(/^\s*[-*•]\s+/, '')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripMarkdown(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>-]/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSentencesSafe(text: string): string[] {
  const placeholder = '\u0000';
  const protectedText = text.replace(
    /\b(U\.S|U\.K|e\.g|i\.e|Dr|Mr|Mrs|Ms|Prof|Inc|Ltd|vs|etc|approx)\.\s+/gi,
    `$1${placeholder} `,
  );
  return protectedText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replaceAll(placeholder, '.').trim())
    .filter(Boolean);
}

function extractCleanCompleteSentences(rawText: string, maxChars = 520): string {
  const cleaned = rawText
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const rawSentences = splitSentencesSafe(cleaned);
  const selected: string[] = [];

  for (const s of rawSentences) {
    const trimmed = s.replace(/^\s*[-*•]\s+/, '').trim();
    if (trimmed.length < 35 || trimmed.length > 240) continue;
    if (!/[.!?]$/.test(trimmed)) continue;
    // Reject truncated ellipsis snippets (e.g. meta descriptions ending in "..." or ",.")
    if (/(\.\.\.|…|,\.)$/.test(trimmed) || /\.\.\./.test(trimmed)) continue;
    if (/https?:\/\//i.test(trimmed)) continue;
    if (
      /cookie|privacy policy|sign in|subscribe|javascript is required|all rights reserved|accept all|terms of service|watch or listen|spotify|apple podcasts/i.test(
        trimmed,
      )
    ) {
      continue;
    }
    // Avoid informal first-person / conversational blog intros
    if (
      /^(i |i'm |i've |i'd |my |we |personally|honestly|not |trust me|below, i )/i.test(trimmed) ||
      /\b(i'm|i've|i will try|my business|sorry|trust me)\b/i.test(trimmed)
    ) {
      continue;
    }
    const prefix = trimmed.slice(0, 40).toLowerCase();
    if (selected.some((existing) => existing.slice(0, 40).toLowerCase() === prefix)) {
      continue;
    }
    selected.push(trimmed);
    if (selected.join(' ').length >= maxChars) break;
  }

  return selected.join(' ');
}

async function fetchGitHubRepoSummary(urlStr: string): Promise<string> {
  try {
    const u = new URL(urlStr);
    if (u.hostname !== 'github.com' && u.hostname !== 'www.github.com') return '';
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length !== 2) return '';
    const [owner, repo] = parts;
    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'DevCastDaily/1.0' },
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!res.ok) return '';
    const data = (await res.json()) as {
      description?: string;
      language?: string;
      stargazers_count?: number;
      topics?: string[];
    };
    const bits: string[] = [];
    if (data.description) {
      const cleanDesc = stripHtmlAndEntities(data.description).replace(/[.!?]*$/, '');
      bits.push(`${cleanDesc}.`);
    }
    if (data.language && typeof data.stargazers_count === 'number') {
      bits.push(
        `The open-source ${data.language} project has earned ${data.stargazers_count.toLocaleString('en-US')} stars on GitHub.`,
      );
    }
    if (Array.isArray(data.topics) && data.topics.length > 0) {
      bits.push(`Key focus areas include ${data.topics.slice(0, 4).join(', ')}.`);
    }
    return bits.join(' ');
  } catch {
    return '';
  }
}

async function fetchArticleExcerpt(rawUrl: string): Promise<string> {
  const validUrl = safeHttpUrl(rawUrl);
  if (!validUrl) return '';

  // Dedicated clean structured summary for GitHub repositories
  const ghSummary = await fetchGitHubRepoSummary(validUrl);
  if (ghSummary) return ghSummary;

  try {
    const res = await fetch(validUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; DevCastDaily/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return '';
    if (!safeHttpUrl(res.url)) return '';
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
      return '';
    }

    const html = (await res.text())
      .slice(0, 160_000)
      .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, ' ')
      .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, ' ')
      .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, ' ');

    const metaDescMatch =
      html.match(
        /<meta[^>]+(?:name=["']description["']|property=["']og:description["'])[^>]+content=["']([^"']+)["']/i,
      ) ||
      html.match(
        /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name=["']description["']|property=["']og:description["'])/i,
      );

    const metaRaw = metaDescMatch ? stripHtmlAndEntities(metaDescMatch[1]) : '';
    const metaDesc =
      metaRaw.length >= 35 && !/(\.\.\.|…|,\.)$/.test(metaRaw)
        ? /[.!?]$/.test(metaRaw)
          ? metaRaw
          : `${metaRaw}.`
        : '';

    const paragraphs: string[] = [];
    const pMatches = html.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) ?? [];
    for (const pHtml of pMatches.slice(0, 16)) {
      const text = stripHtmlAndEntities(pHtml);
      if (text.length >= 50) {
        paragraphs.push(text);
      }
    }

    // Prefer full article paragraph sentences first; only use metaDesc if paragraphs are empty
    const paragraphSentences = extractCleanCompleteSentences(paragraphs.join(' '), 540);
    if (paragraphSentences.length >= 60) {
      return paragraphSentences;
    }
    return extractCleanCompleteSentences(metaDesc, 540) || metaDesc;
  } catch {
    return '';
  }
}

async function fetchHnDiscussionInsight(kidIds: number[]): Promise<string> {
  if (!kidIds.length) return '';
  const candidates: string[] = [];
  await Promise.all(
    kidIds.slice(0, 5).map(async (id) => {
      try {
        const res = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {
          signal: AbortSignal.timeout(2500),
        });
        if (!res.ok) return;
        const comment = (await res.json()) as { text?: string; deleted?: boolean; dead?: boolean };
        if (comment && !comment.deleted && !comment.dead && comment.text) {
          const clean = stripHtmlAndEntities(comment.text);
          const sentences = extractCleanCompleteSentences(clean, 240);
          if (
            sentences &&
            !/\b(i think|i believe|i'm|i've|my |we |personally|lmao|lol)\b/i.test(sentences)
          ) {
            candidates.push(sentences);
          }
        }
      } catch {
        // Ignore single comment error
      }
    }),
  );
  return candidates[0] || '';
}

interface EnrichableNewsItem extends NewsItem {
  _hnKids?: number[];
  _devToId?: number;
}

async function fetchHackerNews(): Promise<EnrichableNewsItem[]> {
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
            kids?: number[];
          };
        } catch {
          return null;
        }
      }),
    );

    const results: EnrichableNewsItem[] = [];
    for (const item of items) {
      if (!item || item.type !== 'story' || !item.title) continue;
      if ((item.score ?? 0) < 25) continue;
      const validUrl =
        safeHttpUrl(item.url) ?? `https://news.ycombinator.com/item?id=${item.id}`;
      const textSentences = item.text
        ? extractCleanCompleteSentences(stripHtmlAndEntities(item.text), 520)
        : '';
      const cleanSummary =
        textSentences ||
        `Engineering story published on ${extractDomain(validUrl)} with ${item.score ?? 0} points and ${item.descendants ?? 0} comments on Hacker News.`;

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
        _hnKids: Array.isArray(item.kids) ? item.kids.slice(0, 5) : undefined,
      });
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchDevTo(): Promise<EnrichableNewsItem[]> {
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

    const results: EnrichableNewsItem[] = [];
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
        ).slice(0, 320),
        score: (art.positive_reactions_count ?? 0) * 2,
        commentsCount: art.comments_count ?? 0,
        publishedAt: art.published_timestamp || new Date().toISOString(),
        tags: Array.isArray(art.tag_list) ? art.tag_list.slice(0, 4) : ['dev'],
        _devToId: art.id,
      });
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchLobsters(): Promise<EnrichableNewsItem[]> {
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

    const results: EnrichableNewsItem[] = [];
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
        summary: `Systems and software engineering article on ${extractDomain(validUrl)} drawing ${item.score ?? 0} votes and ${item.comment_count ?? 0} comments on Lobsters.`,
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

async function fetchGitHubChangelog(): Promise<EnrichableNewsItem[]> {
  try {
    const res = await fetch('https://github.blog/changelog/feed/', {
      headers: { 'User-Agent': 'DevCastDaily/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
    const results: EnrichableNewsItem[] = [];

    for (const block of itemMatches.slice(0, 8)) {
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
      const descMatch = block.match(/<description>([\s\S]*?)<\/description>/);
      const pubMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);

      const title = titleMatch ? stripHtmlAndEntities(titleMatch[1]) : '';
      const validUrl = safeHttpUrl(linkMatch ? stripHtmlAndEntities(linkMatch[1]) : '');
      if (!title || !validUrl) continue;

      const rawSummary = descMatch ? stripHtmlAndEntities(descMatch[1]) : '';
      const cleanSentences = extractCleanCompleteSentences(rawSummary, 520);
      const summary =
        cleanSentences || 'Official developer platform update from GitHub Changelog.';

      results.push({
        id: `gh-${crypto.createHash('sha256').update(validUrl).digest('base64url').slice(0, 14)}`,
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

async function enrichStoryContext(item: EnrichableNewsItem): Promise<NewsItem> {
  let enrichedText = '';

  if (item.source === 'devTo' && item._devToId) {
    try {
      const r = await fetch(`https://dev.to/api/articles/${item._devToId}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'DevCastDaily/1.0' },
        signal: AbortSignal.timeout(3000),
      });
      if (r.ok) {
        const full = (await r.json()) as { body_markdown?: string };
        if (full.body_markdown) {
          enrichedText = extractCleanCompleteSentences(stripMarkdown(full.body_markdown), 540);
        }
      }
    } catch {
      // Ignore enrichment failure
    }
  }

  if (!enrichedText && item.url && !item.url.includes('news.ycombinator.com/item')) {
    enrichedText = await fetchArticleExcerpt(item.url);
  }

  // Only consult objective third-person HN insight if the linked page returned no excerpt
  if (!enrichedText && item.source === 'hackerNews' && item._hnKids?.length) {
    enrichedText = await fetchHnDiscussionInsight(item._hnKids);
  }

  const finalSummary = enrichedText.length >= 60 ? enrichedText : item.summary;

  return {
    id: item.id,
    source: item.source,
    sourceLabel: item.sourceLabel,
    title: item.title,
    url: item.url,
    domain: item.domain,
    summary: finalSummary,
    score: item.score,
    commentsCount: item.commentsCount,
    publishedAt: item.publishedAt,
    tags: item.tags,
  };
}

export async function fetchDevNews(sources: ScheduleConfig['sources']): Promise<NewsItem[]> {
  const jobs: Promise<EnrichableNewsItem[]>[] = [];
  if (sources.hackerNews) jobs.push(fetchHackerNews());
  if (sources.devTo) jobs.push(fetchDevTo());
  if (sources.lobsters) jobs.push(fetchLobsters());
  if (sources.githubBlog) jobs.push(fetchGitHubChangelog());

  if (jobs.length === 0) {
    jobs.push(fetchHackerNews());
  }

  const batches = await Promise.all(jobs);
  const combined = batches.flat();

  // Deduplicate by ID and normalized title prefix
  const seen = new Set<string>();
  const seenIds = new Set<string>();
  const deduped: EnrichableNewsItem[] = [];
  for (const item of combined) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 48);
    if (!key || seen.has(key) || seenIds.has(item.id)) continue;
    seen.add(key);
    seenIds.add(item.id);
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

  const top = deduped.slice(0, 24);
  const enrichedTop = await Promise.all(top.slice(0, 10).map((item) => enrichStoryContext(item)));
  const rest = top.slice(10).map(
    ({ _hnKids: _k, _devToId: _d, ...clean }): NewsItem => clean,
  );

  return [...enrichedTop, ...rest];
}
