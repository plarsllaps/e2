import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { TMP_DIR, VIDEOS_DIR } from './store.ts';
import type { EpisodeScript, ScriptSegment, VideoFormat } from './types.ts';

const execFileAsync = promisify(execFile);

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapAllLines(text: string, maxCharsPerLine: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (`${current} ${word}`.length <= maxCharsPerLine) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines;
}

function buildVerticalSlideSvg(
  segment: ScriptSegment,
  totalStories: number,
  dateStr: string,
): string {
  const isStory = segment.kind === 'story';
  const progressRatio = Math.min(1, Math.max(0.08, (segment.index + 1) / (totalStories + 2)));
  const progressWidth = Math.round(936 * progressRatio);

  const kickerText = isStory
    ? `${String(segment.index).padStart(2, '0')} / ${String(totalStories).padStart(2, '0')}  ·  ${segment.sourceLabel.toUpperCase()}  ·  ${segment.domain}`
    : `${segment.tag}  ·  ${dateStr}`;

  // Adaptive headline sizing for 1080x1920 portrait canvas (936px content width)
  let headlineFontSize = 52;
  let headlineCharsPerLine = 28;
  let headlineLines = wrapAllLines(segment.headline, headlineCharsPerLine);
  if (headlineLines.length > 3) {
    headlineFontSize = 44;
    headlineCharsPerLine = 34;
    headlineLines = wrapAllLines(segment.headline, headlineCharsPerLine);
  }
  if (headlineLines.length > 4) {
    headlineFontSize = 38;
    headlineCharsPerLine = 40;
    headlineLines = wrapAllLines(segment.headline, headlineCharsPerLine);
  }
  const headlineLineStep = headlineFontSize + 14;
  const headlineYStart = 320;
  const headlineSvg = headlineLines
    .map(
      (line, idx) =>
        `<text x="72" y="${headlineYStart + idx * headlineLineStep}" fill="#F8FAFC" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${headlineFontSize}" font-weight="700">${escapeXml(line)}</text>`,
    )
    .join('\n');

  // Adaptive bullet sizing safely above the Shorts progress bar (y=1240)
  const bullets = segment.bullets.slice(0, 3);
  const bulletsStartY = headlineYStart + headlineLines.length * headlineLineStep + 46;
  const maxBulletsEndY = 1205;

  let bulletFontSize = 30;
  let bulletCharsPerLine = 46;
  let bulletLineStep = 40;
  let bulletGap = 28;
  let wrappedBullets = bullets.map((b) => wrapAllLines(b, bulletCharsPerLine));

  const measureHeight = (items: string[][], lineStep: number, gap: number) =>
    items.reduce((acc, lines) => acc + Math.max(1, lines.length) * lineStep + gap, 0);

  if (bulletsStartY + measureHeight(wrappedBullets, bulletLineStep, bulletGap) > maxBulletsEndY) {
    bulletFontSize = 26;
    bulletCharsPerLine = 54;
    bulletLineStep = 34;
    bulletGap = 22;
    wrappedBullets = bullets.map((b) => wrapAllLines(b, bulletCharsPerLine));
  }
  if (bulletsStartY + measureHeight(wrappedBullets, bulletLineStep, bulletGap) > maxBulletsEndY) {
    bulletFontSize = 22;
    bulletCharsPerLine = 64;
    bulletLineStep = 30;
    bulletGap = 16;
    wrappedBullets = bullets.map((b) => wrapAllLines(b, bulletCharsPerLine));
  }

  let bulletCursorY = bulletsStartY;
  const bulletsSvgParts: string[] = [];
  wrappedBullets.forEach((bLines, bIdx) => {
    const numLabel = `0${bIdx + 1}`;
    bulletsSvgParts.push(
      `<text x="72" y="${bulletCursorY}" fill="#EF4444" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="${Math.max(20, bulletFontSize - 4)}" font-weight="700">${numLabel}</text>`,
    );
    bLines.forEach((bLine, lineIdx) => {
      bulletsSvgParts.push(
        `<text x="128" y="${bulletCursorY + lineIdx * bulletLineStep}" fill="#CBD5E1" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${bulletFontSize}" font-weight="400">${escapeXml(bLine)}</text>`,
      );
    });
    bulletCursorY += Math.max(1, bLines.length) * bulletLineStep + bulletGap;
  });

  // Caption placed in the middle-lower safe zone (y=1295..1580), clear of YouTube Shorts bottom UI overlay
  let captionFontSize = 24;
  let captionCharsPerLine = 58;
  let captionLineStep = 32;
  let captionLines = wrapAllLines(segment.narrationText, captionCharsPerLine);
  if (captionLines.length > 6) {
    captionFontSize = 21;
    captionCharsPerLine = 66;
    captionLineStep = 28;
    captionLines = wrapAllLines(segment.narrationText, captionCharsPerLine);
  }
  if (captionLines.length > 8) {
    captionFontSize = 18;
    captionCharsPerLine = 76;
    captionLineStep = 24;
    captionLines = wrapAllLines(segment.narrationText, captionCharsPerLine);
  }
  const captionStartY = 1300;
  const captionSvg = captionLines
    .map(
      (cLine, idx) =>
        `<text x="72" y="${captionStartY + idx * captionLineStep}" fill="#94A3B8" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${captionFontSize}">${escapeXml(cLine)}</text>`,
    )
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#090E1A"/>
      <stop offset="100%" stop-color="#111A2E"/>
    </linearGradient>
    <linearGradient id="barGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#DC2626"/>
      <stop offset="100%" stop-color="#F97316"/>
    </linearGradient>
  </defs>
  <rect width="1080" height="1920" fill="url(#bgGrad)"/>
  <g stroke="#1E293B" stroke-width="1" opacity="0.45">
    <line x1="72" y1="0" x2="72" y2="1920"/>
    <line x1="1008" y1="0" x2="1008" y2="1920"/>
    <line x1="0" y1="185" x2="1080" y2="185"/>
    <line x1="0" y1="1256" x2="1080" y2="1256"/>
  </g>
  <rect x="72" y="114" width="14" height="30" rx="3" fill="#EF4444"/>
  <text x="102" y="139" fill="#F8FAFC" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="28" font-weight="700" letter-spacing="1">DEVCAST DAILY</text>
  <text x="1008" y="139" text-anchor="end" fill="#64748B" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="22">${escapeXml(dateStr)}</text>

  <text x="72" y="255" fill="#94A3B8" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="22" font-weight="600">${escapeXml(kickerText)}</text>

  ${headlineSvg}
  ${bulletsSvgParts.join('\n  ')}

  <rect x="72" y="1226" width="936" height="8" rx="4" fill="#1E293B"/>
  <rect x="72" y="1226" width="${progressWidth}" height="8" rx="4" fill="url(#barGrad)"/>

  ${captionSvg}
</svg>`;
}

export function buildSlideSvg(
  segment: ScriptSegment,
  totalStories: number,
  dateStr: string,
  format: VideoFormat = 'landscape',
): string {
  if (format === 'short') {
    return buildVerticalSlideSvg(segment, totalStories, dateStr);
  }
  const isStory = segment.kind === 'story';
  const progressRatio = Math.min(1, Math.max(0.08, (segment.index + 1) / (totalStories + 2)));
  const progressWidth = Math.round(1680 * progressRatio);

  const kickerText = isStory
    ? `${String(segment.index).padStart(2, '0')} / ${String(totalStories).padStart(2, '0')}  ·  ${segment.sourceLabel.toUpperCase()}  ·  ${segment.domain}`
    : `${segment.tag}  ·  ${dateStr}`;

  // Adaptive headline sizing so full headline fits cleanly without truncation
  let headlineFontSize = 54;
  let headlineCharsPerLine = 52;
  let headlineLines = wrapAllLines(segment.headline, headlineCharsPerLine);
  if (headlineLines.length > 2) {
    headlineFontSize = 46;
    headlineCharsPerLine = 60;
    headlineLines = wrapAllLines(segment.headline, headlineCharsPerLine);
  }
  const headlineLineStep = headlineFontSize + 12;
  const headlineYStart = headlineLines.length <= 1 ? 295 : 265;
  const headlineSvg = headlineLines
    .map(
      (line, idx) =>
        `<text x="120" y="${headlineYStart + idx * headlineLineStep}" fill="#F8FAFC" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${headlineFontSize}" font-weight="700">${escapeXml(line)}</text>`,
    )
    .join('\n');

  // Adaptive bullet sizing so all 3 bullets render completely above the progress bar
  const bullets = segment.bullets.slice(0, 3);
  const bulletsStartY = headlineYStart + headlineLines.length * headlineLineStep + 34;
  const maxBulletsEndY = 845;

  let bulletFontSize = 26;
  let bulletCharsPerLine = 104;
  let bulletLineStep = 34;
  let bulletGap = 20;
  let wrappedBullets = bullets.map((b) => wrapAllLines(b, bulletCharsPerLine));

  const measureBulletsHeight = (items: string[][], lineStep: number, gap: number) =>
    items.reduce((acc, lines) => acc + Math.max(1, lines.length) * lineStep + gap, 0);

  if (bulletsStartY + measureBulletsHeight(wrappedBullets, bulletLineStep, bulletGap) > maxBulletsEndY) {
    bulletFontSize = 23;
    bulletCharsPerLine = 116;
    bulletLineStep = 30;
    bulletGap = 15;
    wrappedBullets = bullets.map((b) => wrapAllLines(b, bulletCharsPerLine));
  }
  if (bulletsStartY + measureBulletsHeight(wrappedBullets, bulletLineStep, bulletGap) > maxBulletsEndY) {
    bulletFontSize = 20;
    bulletCharsPerLine = 132;
    bulletLineStep = 26;
    bulletGap = 12;
    wrappedBullets = bullets.map((b) => wrapAllLines(b, bulletCharsPerLine));
  }

  let bulletCursorY = bulletsStartY;
  const bulletsSvgParts: string[] = [];
  wrappedBullets.forEach((bLines, bIdx) => {
    const numLabel = `0${bIdx + 1}`;
    bulletsSvgParts.push(
      `<text x="120" y="${bulletCursorY}" fill="#EF4444" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="${Math.max(18, bulletFontSize - 4)}" font-weight="600">${numLabel}</text>`,
    );
    bLines.forEach((bLine, lineIdx) => {
      bulletsSvgParts.push(
        `<text x="176" y="${bulletCursorY + lineIdx * bulletLineStep}" fill="#CBD5E1" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${bulletFontSize}" font-weight="400">${escapeXml(bLine)}</text>`,
      );
    });
    bulletCursorY += Math.max(1, bLines.length) * bulletLineStep + bulletGap;
  });

  // Adaptive bottom narration caption so the entire spoken script fits without truncation
  let captionFontSize = 20;
  let captionCharsPerLine = 134;
  let captionLineStep = 26;
  let captionLines = wrapAllLines(segment.narrationText, captionCharsPerLine);
  if (captionLines.length > 4) {
    captionFontSize = 18;
    captionCharsPerLine = 150;
    captionLineStep = 23;
    captionLines = wrapAllLines(segment.narrationText, captionCharsPerLine);
  }
  const captionStartY = captionLines.length <= 3 ? 940 : 928;
  const captionSvg = captionLines
    .map(
      (cLine, idx) =>
        `<text x="120" y="${captionStartY + idx * captionLineStep}" fill="#94A3B8" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${captionFontSize}">${escapeXml(cLine)}</text>`,
    )
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#090E1A"/>
      <stop offset="100%" stop-color="#111A2E"/>
    </linearGradient>
    <linearGradient id="barGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#DC2626"/>
      <stop offset="100%" stop-color="#F97316"/>
    </linearGradient>
  </defs>
  <rect width="1920" height="1080" fill="url(#bgGrad)"/>
  <g stroke="#1E293B" stroke-width="1" opacity="0.45">
    <line x1="120" y1="0" x2="120" y2="1080"/>
    <line x1="1800" y1="0" x2="1800" y2="1080"/>
    <line x1="0" y1="130" x2="1920" y2="130"/>
    <line x1="0" y1="896" x2="1920" y2="896"/>
  </g>
  <rect x="120" y="64" width="14" height="28" rx="3" fill="#EF4444"/>
  <text x="148" y="87" fill="#F8FAFC" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="26" font-weight="700" letter-spacing="1">DEVCAST DAILY</text>
  <text x="1800" y="87" text-anchor="end" fill="#64748B" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="22">${escapeXml(dateStr)}</text>

  <text x="120" y="206" fill="#94A3B8" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="23" font-weight="600">${escapeXml(kickerText)}</text>

  ${headlineSvg}
  ${bulletsSvgParts.join('\n  ')}

  <rect x="120" y="868" width="1680" height="6" rx="3" fill="#1E293B"/>
  <rect x="120" y="868" width="${progressWidth}" height="6" rx="3" fill="url(#barGrad)"/>

  ${captionSvg}
</svg>`;
}

function buildThumbnailSvg(
  title: string,
  dateStr: string,
  storyCount: number,
  format: VideoFormat = 'landscape',
): string {
  const cleanTitle = title
    .replace(/^Dev News \([^)]+\):\s*/i, '')
    .replace(/\s*#Shorts$/i, '')
    .trim();

  if (format === 'short') {
    let fontSize = 58;
    let lines = wrapAllLines(cleanTitle, 18);
    if (lines.length > 4) {
      fontSize = 48;
      lines = wrapAllLines(cleanTitle, 22);
    }
    const lineStep = fontSize + 18;
    const startY = 390;
    const textSvg = lines
      .map(
        (line, idx) =>
          `<text x="64" y="${startY + idx * lineStep}" fill="#FFFFFF" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${fontSize}" font-weight="700">${escapeXml(line)}</text>`,
      )
      .join('\n');

    return `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280" viewBox="0 0 720 1280">
  <defs>
    <linearGradient id="thumbBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#090E1A"/>
      <stop offset="100%" stop-color="#172036"/>
    </linearGradient>
  </defs>
  <rect width="720" height="1280" fill="url(#thumbBg)"/>
  <rect x="0" y="0" width="720" height="12" fill="#EF4444"/>
  <rect x="64" y="130" width="248" height="48" rx="6" fill="#EF4444"/>
  <text x="188" y="162" text-anchor="middle" fill="#FFFFFF" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="24" font-weight="700">DEVCAST DAILY</text>
  <text x="64" y="232" fill="#94A3B8" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="22">${escapeXml(dateStr)} · ${storyCount} STORIES · 9:16</text>
  ${textSvg}
  <text x="64" y="1090" fill="#64748B" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="20">HACKER NEWS · DEV.TO · LOBSTERS · GITHUB</text>
</svg>`;
  }

  let fontSize = 74;
  let lines = wrapAllLines(cleanTitle, 25);
  if (lines.length > 3) {
    fontSize = 60;
    lines = wrapAllLines(cleanTitle, 31);
  }
  const lineStep = fontSize + 18;
  const startY = lines.length <= 2 ? 270 : 220;
  const textSvg = lines
    .map(
      (line, idx) =>
        `<text x="90" y="${startY + idx * lineStep}" fill="#FFFFFF" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${fontSize}" font-weight="700">${escapeXml(line)}</text>`,
    )
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="thumbBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#090E1A"/>
      <stop offset="100%" stop-color="#172036"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#thumbBg)"/>
  <rect x="0" y="0" width="1280" height="10" fill="#EF4444"/>
  <rect x="90" y="84" width="248" height="48" rx="6" fill="#EF4444"/>
  <text x="214" y="116" text-anchor="middle" fill="#FFFFFF" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="24" font-weight="700">DEVCAST DAILY</text>
  <text x="364" y="116" fill="#94A3B8" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="24">${escapeXml(dateStr)} · ${storyCount} STORIES</text>
  ${textSvg}
  <text x="90" y="646" fill="#64748B" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="24">HACKER NEWS · DEV.TO · LOBSTERS · GITHUB</text>
</svg>`;
}

async function getAudioDurationSec(audioPath: string): Promise<number> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    audioPath,
  ]);
  const parsed = parseFloat(stdout.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 5;
}

async function synthesizeWithEdgeTts(
  text: string,
  voice: string,
  outDir: string,
  outMp3Path: string,
): Promise<boolean> {
  try {
    const segDir = path.join(outDir, `tts_${path.basename(outMp3Path, '.mp3')}`);
    fs.mkdirSync(segDir, { recursive: true });
    const tts = new MsEdgeTTS();
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioFilePath } = await tts.toFile(segDir, text);
    fs.renameSync(audioFilePath, outMp3Path);
    tts.close();
    const stat = fs.statSync(outMp3Path);
    return stat.size > 500;
  } catch (err) {
    console.warn('Edge TTS failed, falling back to local flite synthesizer:', err);
    return false;
  }
}

async function synthesizeWithFlite(text: string, outMp3Path: string): Promise<void> {
  const safeText =
    text
      .replace(/['"`\\:;=\[\],]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'DevCast Daily update.';
  await execFileAsync('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `flite=text='${safeText}':voice=rms`,
    '-ar',
    '24000',
    '-ac',
    '1',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '64k',
    outMp3Path,
  ]);
}

export interface RenderResult {
  videoFilename: string;
  thumbnailFilename: string;
  durationSec: number;
  fileSizeBytes: number;
  ttsEngine: 'msedge-neural' | 'flite-local';
  segments: ScriptSegment[];
}

export async function renderEpisodeVideo(
  episodeId: string,
  dateStr: string,
  script: EpisodeScript,
  voice: string,
  onProgress?: (stage: 'synthesizing_audio' | 'rendering_video', pct: number, msg: string) => void,
): Promise<RenderResult> {
  const workDir = path.resolve(TMP_DIR, episodeId);
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(VIDEOS_DIR, { recursive: true });

  const isShort = script.format === 'short';
  const targetWidth = isShort ? 1080 : 1920;
  const targetHeight = isShort ? 1920 : 1080;
  const segmentPadSec = isShort ? 0.35 : 0.65;
  const resolutionLabel = isShort ? '9:16 Short' : '1080p';

  const totalStories = script.segments.filter((s) => s.kind === 'story').length;
  let usedFliteFallback = false;
  const segmentMp4s: string[] = [];
  const updatedSegments: ScriptSegment[] = [];
  let totalDuration = 0;

  try {
    // 1. Synthesize audio + SVG slide PNG per segment
    for (let i = 0; i < script.segments.length; i++) {
      const seg = script.segments[i];
      const pctBase = 30 + Math.round((i / script.segments.length) * 35);
      onProgress?.(
        'synthesizing_audio',
        pctBase,
        `Synthesizing voiceover (${i + 1}/${script.segments.length}): ${seg.sourceLabel}`,
      );

      const audioPath = path.join(workDir, `seg_${i}.mp3`);
      const ok = await synthesizeWithEdgeTts(seg.narrationText, voice, workDir, audioPath);
      if (!ok) {
        usedFliteFallback = true;
        await synthesizeWithFlite(seg.narrationText, audioPath);
      }

      const rawDuration = await getAudioDurationSec(audioPath);
      const paddedDuration = Number((rawDuration + segmentPadSec).toFixed(2));
      totalDuration += paddedDuration;
      updatedSegments.push({ ...seg, durationSec: paddedDuration });

      const svgPath = path.join(workDir, `slide_${i}.svg`);
      const pngPath = path.join(workDir, `slide_${i}.png`);
      fs.writeFileSync(
        svgPath,
        buildSlideSvg(seg, totalStories, dateStr, script.format),
        'utf8',
      );

      // Render crisp PNG from SVG via ffmpeg librsvg
      await execFileAsync('ffmpeg', ['-y', '-i', svgPath, pngPath, '-loglevel', 'error']);

      // Render individual segment video with subtle ambient pad and clean fade
      const segMp4Path = path.join(workDir, `seg_${i}.mp4`);
      onProgress?.(
        'rendering_video',
        65 + Math.round((i / script.segments.length) * 20),
        `Encoding ${resolutionLabel} segment ${i + 1}/${script.segments.length}`,
      );

      await execFileAsync('ffmpeg', [
        '-y',
        '-loop',
        '1',
        '-framerate',
        '24',
        '-i',
        pngPath,
        '-i',
        audioPath,
        '-f',
        'lavfi',
        '-i',
        `aevalsrc=0.012*sin(2*PI*110*t)+0.008*sin(2*PI*164.81*t)+0.006*sin(2*PI*220*t):s=44100:d=${paddedDuration}`,
        '-filter_complex',
        `[0:v]scale=${targetWidth}:${targetHeight},fade=t=in:st=0:d=0.25,fade=t=out:st=${Math.max(0.3, paddedDuration - 0.25)}:d=0.25[v];[1:a]aresample=44100,apad=pad_dur=${segmentPadSec},atrim=0:${paddedDuration}[voice];[2:a]afade=t=in:st=0:d=0.3,afade=t=out:st=${Math.max(0.35, paddedDuration - 0.3)}:d=0.3[bed];[voice][bed]amix=inputs=2:duration=first:dropout_transition=0[a]`,
        '-map',
        '[v]',
        '-map',
        '[a]',
        '-t',
        String(paddedDuration),
        '-r',
        '24',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-tune',
        'stillimage',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        segMp4Path,
        '-loglevel',
        'error',
      ]);

      segmentMp4s.push(segMp4Path);
    }

    // 2. Concatenate all segments into final faststart MP4
    onProgress?.('rendering_video', 88, `Assembling final ${resolutionLabel} MP4 master...`);
    const concatListPath = path.join(workDir, 'concat.txt');
    const concatBody = segmentMp4s.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n');
    fs.writeFileSync(concatListPath, concatBody, 'utf8');

    const videoFilename = `devcast_${episodeId}.mp4`;
    const finalVideoPath = path.resolve(VIDEOS_DIR, videoFilename);

    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      concatListPath,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      finalVideoPath,
      '-loglevel',
      'error',
    ]);

    // 3. Generate JPG thumbnail matching video aspect ratio
    const thumbSvgPath = path.join(workDir, 'thumb.svg');
    const thumbnailFilename = `thumb_${episodeId}.jpg`;
    const finalThumbPath = path.resolve(VIDEOS_DIR, thumbnailFilename);
    fs.writeFileSync(
      thumbSvgPath,
      buildThumbnailSvg(script.youtubeTitle, dateStr, totalStories, script.format),
      'utf8',
    );
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      thumbSvgPath,
      '-q:v',
      '3',
      finalThumbPath,
      '-loglevel',
      'error',
    ]);

    const videoStat = fs.statSync(finalVideoPath);
    return {
      videoFilename,
      thumbnailFilename,
      durationSec: Math.round(totalDuration),
      fileSizeBytes: videoStat.size,
      ttsEngine: usedFliteFallback ? 'flite-local' : 'msedge-neural',
      segments: updatedSegments,
    };
  } finally {
    // Cleanup temporary working files
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
