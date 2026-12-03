import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { EpisodeScript, NewsItem, ScriptSegment, VideoFormat } from './types.ts';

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

function buildShortNarration(story: NewsItem, indexNum: number): string {
  const cleaned = story.summary.replace(/\s+/g, ' ').trim();
  const sentences = splitSentencesSafe(cleaned).filter(
    (s) => s.length >= 25 && /[.!?]$/.test(s),
  );

  const picked: string[] = [];
  for (const s of sentences) {
    if (picked.join(' ').length + s.length > 165 && picked.length > 0) break;
    picked.push(s);
    if (picked.length === 2) break;
  }

  const detailBody = picked.join(' ');
  const cleanTitle = story.title.replace(/["<>]/g, '').replace(/[.!?]+$/, '');
  const isGenericFallback =
    detailBody.startsWith('Engineering story published on') ||
    detailBody.startsWith('Systems and software engineering article on');

  if (detailBody && !isGenericFallback) {
    return `${indexNum}. ${cleanTitle}. ${detailBody}`;
  }
  return `${indexNum}. ${cleanTitle} is trending on ${story.sourceLabel} with ${story.score} points today.`;
}

function buildDeterministicScript(
  stories: NewsItem[],
  date: Date,
  format: VideoFormat = 'landscape',
): EpisodeScript {
  const isShort = format === 'short';
  const activeStories = isShort ? stories.slice(0, 3) : stories;
  const dateLabel = formatDateLabel(date);
  const leadHeadline = activeStories[0]?.title ?? 'Top Software Engineering Updates';
  const shortLead = leadHeadline.length > 46 ? `${leadHeadline.slice(0, 43)}...` : leadHeadline;

  const segments: ScriptSegment[] = [
    {
      index: 0,
      kind: 'intro',
      sourceLabel: 'DevCast Daily',
      domain: 'devcast.daily',
      headline: isShort ? `Dev News Short · ${dateLabel}` : `Developer News · ${dateLabel}`,
      bullets: isShort
        ? [
            `${activeStories.length} fast developer headlines today`,
            `Sources: ${Array.from(new Set(activeStories.map((s) => s.sourceLabel))).join(', ')}`,
          ]
        : [
            `${activeStories.length} deep-dive engineering stories curated today`,
            `Sources: ${Array.from(new Set(activeStories.map((s) => s.sourceLabel))).join(', ')}`,
          ],
      narrationText: isShort
        ? `Top ${activeStories.length} developer news updates for ${dateLabel}. Let's jump right in.`
        : `Welcome to DevCast Daily for ${dateLabel}. Today we break down ${activeStories.length} top software engineering stories, releases, and technical discussions trending across the developer community.`,
      tag: isShort ? 'DAILY SHORT' : 'DAILY BRIEFING',
    },
  ];

  activeStories.forEach((story, idx) => {
    const num = idx + 1;
    const allBullets = splitIntoBullets(
      story.summary,
      story.sourceLabel,
      story.score,
      story.commentsCount,
    );
    const cleanTitle = story.title.replace(/["<>]/g, '');
    segments.push({
      index: num,
      kind: 'story',
      storyId: story.id,
      sourceLabel: story.sourceLabel,
      domain: story.domain,
      headline: cleanTitle,
      bullets: isShort ? allBullets.slice(0, 2) : allBullets,
      narrationText: isShort
        ? buildShortNarration(story, num)
        : buildExpandedNarration(story, num),
      tag: story.tags[0]?.toUpperCase() || 'DEV NEWS',
    });
  });

  segments.push({
    index: activeStories.length + 1,
    kind: 'outro',
    sourceLabel: 'DevCast Daily',
    domain: 'devcast.daily',
    headline: 'Full Links in Description',
    bullets: [
      'All original articles & discussions linked below',
      isShort ? 'New developer news short published daily' : 'New developer news episode published daily',
    ],
    narrationText: isShort
      ? `Every article link is in the description below. Follow for daily developer updates.`
      : `That wraps up today's developer news for ${dateLabel}. Every source article and discussion thread is linked in the video description below. Thanks for watching, and see you tomorrow.`,
    tag: 'WRAP UP',
  });

  const linksList = activeStories
    .map((s, idx) => `${idx + 1}. ${s.title} (${s.sourceLabel})\n${s.url}`)
    .join('\n\n');

  const allTags = Array.from(
    new Set([
      'ai',
      ...(isShort ? ['shorts'] : []),
      'developer news',
      'software engineering',
      'programming',
      'tech news',
      'coding',
      ...activeStories.flatMap((s) => s.tags),
    ]),
  ).slice(0, 15);

  const sourcesHeader = Array.from(new Set(activeStories.map((s) => s.sourceLabel))).join(', ');

  return {
    format,
    youtubeTitle: (isShort
      ? `Dev News (${dateLabel}): ${shortLead} #Shorts`
      : `Dev News (${dateLabel}): ${shortLead}`
    ).slice(0, 100),
    youtubeDescription: `${
      isShort
        ? `Daily developer & software engineering news short for ${dateLabel}.`
        : `Daily developer & software engineering news for ${dateLabel}.`
    }\n\nSources: ${sourcesHeader}\n\nStories covered in this episode:\n\n${linksList}\n\n${
      isShort ? '#Shorts #DevNews #SoftwareEngineering #Programming' : '#DevNews #SoftwareEngineering #Programming'
    }`,
    tags: allTags,
    generatedBy: 'local-zero-cost-engine',
    segments,
  };
}

export async function generateEpisodeScript(
  stories: NewsItem[],
  date = new Date(),
  format: VideoFormat = 'landscape',
): Promise<EpisodeScript> {
  const isShort = format === 'short';
  const activeStories = isShort ? stories.slice(0, 3) : stories;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return buildDeterministicScript(activeStories, date, format);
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
    const storyContext = activeStories
      .map(
        (s, idx) =>
          `[${idx + 1}] ID=${s.id} | Source=${s.sourceLabel} | Domain=${s.domain} | Score=${s.score} | Comments=${s.commentsCount} | Title="${s.title}" | ArticleContext="${s.summary}"`,
      )
      .join('\n');

    const promptText = isShort
      ? `Create a punchy, fast-paced under-55-second vertical YouTube Shorts developer news script for ${dateLabel} from these ${activeStories.length} stories:\n\n${storyContext}`
      : `Create a substantive, informative daily developer news YouTube video script for ${dateLabel} from these stories and their article/community context:\n\n${storyContext}`;

    const sysInstruction = isShort
      ? 'You are an energetic software engineering news host for vertical short-form video (YouTube Shorts under 55 seconds total). Keep the entire script around 115-135 words total: an 8-12 word hook introNarration, 28-35 words of clear spoken explanation per story covering what happened and why it matters (plain spoken English, no markdown or special symbols), and an 8-12 word outroNarration. Also provide 2 complete-sentence slide bullet points per story without truncating them, and craft a punchy YouTube title under 75 characters (do not include [AI] in title).'
      : 'You are an experienced software engineering news host. Do NOT just read headlines. For each story, write a rich 55-75 word spoken explanation covering what happened, specific technical details from the ArticleContext, and why it matters to developers (plain spoken English, no markdown or special symbols). Also provide 3 complete-sentence slide bullet points per story without truncating them, and craft an accurate YouTube title under 85 characters.';

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: promptText,
      config: {
        abortSignal: AbortSignal.timeout(20_000),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction: sysInstruction,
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
      return buildDeterministicScript(activeStories, date, format);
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
        headline: isShort
          ? `Dev News Short · ${dateLabel}`
          : `Developer News Briefing · ${dateLabel}`,
        bullets: [
          isShort
            ? `${activeStories.length} fast engineering updates today`
            : `${activeStories.length} top engineering updates from today`,
          `Sources: ${Array.from(new Set(activeStories.map((s) => s.sourceLabel))).join(', ')}`,
        ],
        narrationText: parsed.introNarration,
        tag: isShort ? 'DAILY SHORT' : 'DAILY BRIEFING',
      },
    ];

    activeStories.forEach((story, idx) => {
      const generated = parsed.stories[idx];
      const fallbackBullets = splitIntoBullets(
        story.summary,
        story.sourceLabel,
        story.score,
        story.commentsCount,
      );
      const maxB = isShort ? 2 : 3;
      segments.push({
        index: idx + 1,
        kind: 'story',
        storyId: story.id,
        sourceLabel: story.sourceLabel,
        domain: story.domain,
        headline: generated?.headline || story.title,
        bullets: generated?.bullets?.length
          ? generated.bullets.slice(0, maxB)
          : fallbackBullets.slice(0, maxB),
        narrationText:
          generated?.narrationText ||
          (isShort ? buildShortNarration(story, idx + 1) : buildExpandedNarration(story, idx + 1)),
        tag: (generated?.tag || story.tags[0] || 'DEV NEWS').toUpperCase(),
      });
    });

    segments.push({
      index: activeStories.length + 1,
      kind: 'outro',
      sourceLabel: 'DevCast Daily',
      domain: 'devcast.daily',
      headline: 'Full Links in Description',
      bullets: [
        'Direct links to every article below',
        isShort ? 'New dev short published daily' : 'New briefing published daily',
      ],
      narrationText: parsed.outroNarration,
      tag: 'WRAP UP',
    });

    const linksList = activeStories
      .map((s, idx) => `${idx + 1}. ${s.title} (${s.sourceLabel})\n${s.url}`)
      .join('\n\n');

    const rawTitle = parsed.youtubeTitle.trim();
    const finalTitle =
      isShort && !/#shorts/i.test(rawTitle)
        ? `${rawTitle.slice(0, 91)} #Shorts`
        : rawTitle.slice(0, 100);
    const mergedTags = Array.from(
      new Set(['ai', ...(isShort ? ['shorts'] : []), ...parsed.tags]),
    ).slice(0, 15);
    const sourcesHeader = Array.from(new Set(activeStories.map((s) => s.sourceLabel))).join(', ');

    return {
      format,
      youtubeTitle: finalTitle.slice(0, 100),
      youtubeDescription: `${
        isShort
          ? `Daily developer & software engineering news short for ${dateLabel}.`
          : `Daily developer & software engineering news for ${dateLabel}.`
      }\n\nSources: ${sourcesHeader}\n\nStories covered in this episode:\n\n${linksList}\n\n${
        isShort ? '#Shorts #DevNews #SoftwareEngineering #Programming' : '#DevNews #SoftwareEngineering #Programming'
      }`,
      tags: mergedTags,
      generatedBy: 'gemini-4-hydrogen',
      segments,
    };
  } catch (err) {
    console.warn('Gemini free-tier script generation fallback triggered:', err);
    return buildDeterministicScript(activeStories, date, format);
  }
}
