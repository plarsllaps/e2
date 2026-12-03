import { GoogleGenAI, Type } from '@google/genai';
import type { EpisodeScript, NewsItem, ScriptSegment } from './types.ts';

function formatDateLabel(date: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function splitIntoBullets(text: string, fallbackSource: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 12);
  if (sentences.length >= 2) {
    return sentences.slice(0, 3).map((s) => (s.length > 110 ? `${s.slice(0, 107)}...` : s));
  }
  return [
    cleaned.length > 110 ? `${cleaned.slice(0, 107)}...` : cleaned,
    `Featured today on ${fallbackSource}.`,
  ];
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
      headline: `Developer News Briefing · ${dateLabel}`,
      bullets: [
        `${stories.length} top engineering stories curated today`,
        `Sources: ${Array.from(new Set(stories.map((s) => s.sourceLabel))).join(', ')}`,
      ],
      narrationText: `Welcome to DevCast Daily for ${dateLabel}. Here are the top ${stories.length} developer and software engineering stories trending across the community today.`,
      tag: 'DAILY BRIEFING',
    },
  ];

  stories.forEach((story, idx) => {
    const num = idx + 1;
    const bullets = splitIntoBullets(story.summary, story.sourceLabel);
    const cleanTitle = story.title.replace(/["<>]/g, '');
    segments.push({
      index: num,
      kind: 'story',
      storyId: story.id,
      sourceLabel: story.sourceLabel,
      domain: story.domain,
      headline: cleanTitle,
      bullets,
      narrationText: `Story ${num}, from ${story.sourceLabel}: ${cleanTitle}. ${bullets[0]}`,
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
      'All original articles linked below',
      'Automated daily developer briefing',
    ],
    narrationText: `That wraps up today's developer briefing for ${dateLabel}. Check the video description for direct links to every story, and see you tomorrow.`,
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
          `[${idx + 1}] ID=${s.id} | Source=${s.sourceLabel} | Domain=${s.domain} | Score=${s.score} | Title="${s.title}" | Summary="${s.summary}"`,
      )
      .join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Create a tight, factual, engaging daily developer news YouTube video script for ${dateLabel} from these stories:\n\n${storyContext}`,
      config: {
        systemInstruction:
          'You are a concise, authoritative developer news anchor. Keep each story narration crisp (25-40 spoken words, plain spoken English without markdown or symbols), provide 2 short bullet points per slide (max 95 characters each), and craft an accurate, clickable YouTube title under 85 characters.',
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
            : splitIntoBullets(story.summary, story.sourceLabel),
        narrationText:
          generated?.narrationText || `Story ${idx + 1}: ${story.title}. ${story.summary}`,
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
