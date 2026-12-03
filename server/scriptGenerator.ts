import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { EpisodeScript, NewsItem, ScriptSegment } from './types.ts';

function formatDateLabel(date: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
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

function splitIntoBullets(text: string, fallbackSource: string, score: number, comments: number): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const sentences = splitSentencesSafe(cleaned).filter((s) => s.length > 18);

  const bullets: string[] = [];
  for (const s of sentences) {
    if (!bullets.includes(s)) {
      bullets.push(s);
    }
    if (bullets.length === 3) break;
  }

  if (bullets.length === 0 && cleaned) {
    bullets.push(cleaned);
  }
  if (bullets.length < 2) {
    bullets.push(`Active engineering discussion on ${fallbackSource} (${score} points, ${comments} comments).`);
  }
  if (bullets.length < 3) {
    bullets.push(`Source: ${fallbackSource} — full technical link included in the description.`);
  }
  return bullets.slice(0, 3);
}

function buildExpandedNarration(story: NewsItem, indexNum: number): string {
  const cleaned = story.summary.replace(/\s+/g, ' ').trim();
  const sentences = splitSentencesSafe(cleaned).filter(
    (s) => s.length >= 25 && /[.!?]$/.test(s),
  );

  const picked: string[] = [];
  for (const s of sentences) {
    if (picked.join(' ').length + s.length > 360 && picked.length > 0) break;
    picked.push(s);
    if (picked.length === 3) break;
  }

  const detailBody = picked.join(' ');
  const cleanTitle = story.title.replace(/["<>]/g, '').replace(/[.!?]+$/, '');
  const engagementTail =
    story.commentsCount > 0
      ? `This story has drawn ${story.score} points and ${story.commentsCount} comments on ${story.sourceLabel}.`
      : `This update is featured today on ${story.sourceLabel}.`;

  const isGenericFallback =
    detailBody.startsWith('Engineering story published on') ||
    detailBody.startsWith('Systems and software engineering article on');

  if (detailBody && !isGenericFallback) {
    return `Story ${indexNum}, from ${story.sourceLabel}: ${cleanTitle}. ${detailBody} ${engagementTail}`;
  }

  return `Story ${indexNum}, from ${story.sourceLabel}: ${cleanTitle}. Published via ${story.domain}, this story is gaining traction across the engineering community today. ${engagementTail}`;
}

function buildDeterministicScript(stories: NewsItem[], date: Date): EpisodeScript {
  const dateLabel = formatDateLabel(date);
  const leadHeadline = stories[0]?.title ?? 'Top Software Engineering Updates';
  const shortLead = leadHeadline.length > 52 ? `${leadHeadline.slice(0, 49)}...` : leadHeadline;

  const segments: ScriptSegment[] = [
    {
      index: 0,
      kind: 'intro',
      sourceLabel: 'DevCast Daily',
      domain: 'devcast.daily',
      headline: `Developer News · ${dateLabel}`,
      bullets: [
        `${stories.length} deep-dive engineering stories curated today`,
        `Sources: ${Array.from(new Set(stories.map((s) => s.sourceLabel))).join(', ')}`,
      ],
      narrationText: `Welcome to DevCast Daily for ${dateLabel}. Today we break down ${stories.length} top software engineering stories, releases, and technical discussions trending across the developer community.`,
      tag: 'DAILY BRIEFING',
    },
  ];

  stories.forEach((story, idx) => {
    const num = idx + 1;
    const bullets = splitIntoBullets(story.summary, story.sourceLabel, story.score, story.commentsCount);
    const cleanTitle = story.title.replace(/["<>]/g, '');
    segments.push({
      index: num,
      kind: 'story',
      storyId: story.id,
      sourceLabel: story.sourceLabel,
      domain: story.domain,
      headline: cleanTitle,
      bullets,
      narrationText: buildExpandedNarration(story, num),
      tag: story.tags[0]?.toUpperCase() || 'DEV NEWS',
    });
  });

  segments.push({
    index: stories.length + 1,
    kind: 'outro',
    sourceLabel: 'DevCast Daily',
    domain: 'devcast.daily',
    headline: 'Full Links in Description',
    bullets: [
      'All original articles & discussions linked below',
      'New developer news episode published daily',
    ],
    narrationText: `That wraps up today's developer news for ${dateLabel}. Every source article and discussion thread is linked in the video description below. Thanks for watching, and see you tomorrow.`,
    tag: 'WRAP UP',
  });

  const linksList = stories
    .map((s, idx) => `${idx + 1}. ${s.title} (${s.sourceLabel})\n${s.url}`)
    .join('\n\n');

  const allTags = Array.from(
    new Set([
      'ai',
      'developer news',
      'software engineering',
      'programming',
      'tech news',
      'coding',
      ...stories.flatMap((s) => s.tags),
    ]),
  ).slice(0, 15);

  const sourcesHeader = Array.from(new Set(stories.map((s) => s.sourceLabel))).join(', ');

  return {
    youtubeTitle: `Dev News (${dateLabel}): ${shortLead}`.slice(0, 100),
    youtubeDescription: `Daily developer & software engineering news for ${dateLabel}.\n\nSources: ${sourcesHeader}\n\nStories covered in this episode:\n\n${linksList}\n\n#DevNews #SoftwareEngineering #Programming`,
    tags: allTags,
    generatedBy: 'local-zero-cost-engine',
    segments,
  };
}

export async function generateEpisodeScript(stories: NewsItem[], date = new Date()): Promise<EpisodeScript> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return buildDeterministicScript(stories, date);
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const dateLabel = formatDateLabel(date);
    const storyContext = stories
      .map(
        (s, idx) =>
          `[${idx + 1}] ID=${s.id} | Source=${s.sourceLabel} | Domain=${s.domain} | Score=${s.score} | Comments=${s.commentsCount} | Title="${s.title}" | ArticleContext="${s.summary}"`,
      )
      .join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Create a substantive, informative daily developer news YouTube video script for ${dateLabel} from these stories and their article/community context:\n\n${storyContext}`,
      config: {
        abortSignal: AbortSignal.timeout(20_000),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are an experienced software engineering news host. Do NOT just read headlines. For each story, write a rich 55-75 word spoken explanation covering what happened, specific technical details from the ArticleContext, and why it matters to developers (plain spoken English, no markdown or special symbols). Also provide 3 complete-sentence slide bullet points per story without truncating them, and craft an accurate YouTube title under 85 characters.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            youtubeTitle: { type: Type.STRING },
            introNarration: { type: Type.STRING },
            outroNarration: { type: Type.STRING },
            tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            stories: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  headline: { type: Type.STRING },
                  bullets: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  narrationText: { type: Type.STRING },
                  tag: { type: Type.STRING },
                },
                required: ['headline', 'bullets', 'narrationText', 'tag'],
              },
            },
          },
          required: ['youtubeTitle', 'introNarration', 'outroNarration', 'tags', 'stories'],
        },
      },
    });

    const rawJson = (response.text ?? '').trim();
    if (!rawJson) {
      return buildDeterministicScript(stories, date);
    }

    const parsed = JSON.parse(rawJson) as {
      youtubeTitle: string;
      introNarration: string;
      outroNarration: string;
      tags: string[];
      stories: Array<{
        headline: string;
        bullets: string[];
        narrationText: string;
        tag: string;
      }>;
    };

    const segments: ScriptSegment[] = [
      {
        index: 0,
        kind: 'intro',
        sourceLabel: 'DevCast Daily',
        domain: 'devcast.daily',
        headline: `Developer News Briefing · ${dateLabel}`,
        bullets: [
          `${stories.length} top engineering updates from today`,
          `Sources: ${Array.from(new Set(stories.map((s) => s.sourceLabel))).join(', ')}`,
        ],
        narrationText: parsed.introNarration,
        tag: 'DAILY BRIEFING',
      },
    ];

    stories.forEach((story, idx) => {
      const generated = parsed.stories[idx];
      segments.push({
        index: idx + 1,
        kind: 'story',
        storyId: story.id,
        sourceLabel: story.sourceLabel,
        domain: story.domain,
        headline: generated?.headline || story.title,
        bullets:
          generated?.bullets?.length
            ? generated.bullets.slice(0, 3)
            : splitIntoBullets(story.summary, story.sourceLabel, story.score, story.commentsCount),
        narrationText:
          generated?.narrationText || buildExpandedNarration(story, idx + 1),
        tag: (generated?.tag || story.tags[0] || 'DEV NEWS').toUpperCase(),
      });
    });

    segments.push({
      index: stories.length + 1,
      kind: 'outro',
      sourceLabel: 'DevCast Daily',
      domain: 'devcast.daily',
      headline: 'Full Links in Description',
      bullets: ['Direct links to every article below', 'New briefing published daily'],
      narrationText: parsed.outroNarration,
      tag: 'WRAP UP',
    });

    const linksList = stories
      .map((s, idx) => `${idx + 1}. ${s.title} (${s.sourceLabel})\n${s.url}`)
      .join('\n\n');

    const rawTitle = parsed.youtubeTitle.trim();
    const mergedTags = Array.from(new Set(['ai', ...parsed.tags])).slice(0, 15);
    const sourcesHeader = Array.from(new Set(stories.map((s) => s.sourceLabel))).join(', ');

    return {
      youtubeTitle: rawTitle.slice(0, 100),
      youtubeDescription: `Daily developer & software engineering news for ${dateLabel}.\n\nSources: ${sourcesHeader}\n\nStories covered in this episode:\n\n${linksList}\n\n#DevNews #SoftwareEngineering #Programming`,
      tags: mergedTags,
      generatedBy: 'gemini-4-hydrogen',
      segments,
    };
  } catch (err) {
    console.warn('Gemini free-tier script generation fallback triggered:', err);
    return buildDeterministicScript(stories, date);
  }
}
