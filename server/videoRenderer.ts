import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { TMP_DIR, VIDEOS_DIR } from './store.ts';
import type { EpisodeScript, ScriptSegment } from './types.ts';

const execFileAsync = promisify(execFile);

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + ' ' + word).length <= maxChars) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) {
        break;
      }
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines) {
    const consumedWords = lines.join(' ').split(' ').length;
    if (consumedWords < words.length) {
      const last = lines[maxLines - 1];
      lines[maxLines - 1] = last.length > maxChars - 3 ? `${last.slice(0, maxChars - 3)}...` : `${last}...`;
    }
  }
  return lines;
}

function buildSlideSvg(
  segment: ScriptSegment,
  totalStories: number,
  dateStr: string,
): string {
  const isStory = segment.kind === 'story';
  const progressRatio = Math.min(1, Math.max(0.08, (segment.index + 1) / (totalStories + 2)));
  const progressWidth = Math.round(1680 * progressRatio);

  const kickerText = isStory
    ? `${String(segment.index).padStart(2, '0')} / ${String(totalStories).padStart(2, '0')}  ·  ${segment.sourceLabel.toUpperCase()}  ·  ${segment.domain}`
    : `${segment.tag}  ·  ${dateStr}`;

  const headlineLines = wrapLines(segment.headline, 38, 3);
  const headlineYStart = headlineLines.length <= 2 ? 360 : 320;
  const headlineSvg = headlineLines
    .map(
      (line, idx) =>
        `<text x="120" y="${headlineYStart + idx * 78}" fill="#F8FAFC" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="62" font-weight="700">${escapeXml(line)}</text>`,
    )
    .join('\n');

  const bulletsStartY = headlineYStart + headlineLines.length * 78 + 56;
  let bulletCursorY = bulletsStartY;
  const bulletsSvgParts: string[] = [];

  segment.bullets.slice(0, 3).forEach((bullet, bIdx) => {
    const bLines = wrapLines(bullet, 68, 2);
    const numLabel = `0${bIdx + 1}`;
    bulletsSvgParts.push(
      `<text x="120" y="${bulletCursorY}" fill="#EF4444" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="24" font-weight="600">${numLabel}</text>`,
    );
    bLines.forEach((bLine, lineIdx) => {
      bulletsSvgParts.push(
        `<text x="180" y="${bulletCursorY + lineIdx * 38}" fill="#CBD5E1" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="30" font-weight="400">${escapeXml(bLine)}</text>`,
      );
    });
    bulletCursorY += bLines.length * 38 + 26;
  });

  const captionLines = wrapLines(segment.narrationText, 92, 2);
  const captionSvg = captionLines
    .map(
      (cLine, idx) =>
        `<text x="120" y="${966 + idx * 32}" fill="#94A3B8" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="24">${escapeXml(cLine)}</text>`,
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
    <line x1="0" y1="905" x2="1920" y2="905"/>
  </g>
  <rect x="120" y="64" width="14" height="28" rx="3" fill="#EF4444"/>
  <text x="148" y="87" fill="#F8FAFC" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="26" font-weight="700" letter-spacing="1">DEVCAST DAILY</text>
  <text x="1800" y="87" text-anchor="end" fill="#64748B" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="22">${escapeXml(dateStr)}</text>

  <text x="120" y="218" fill="#94A3B8" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="24" font-weight="600">${escapeXml(kickerText)}</text>

  ${headlineSvg}
  ${bulletsSvgParts.join('\n  ')}

  <rect x="120" y="876" width="1680" height="6" rx="3" fill="#1E293B"/>
  <rect x="120" y="876" width="${progressWidth}" height="6" rx="3" fill="url(#barGrad)"/>

  ${captionSvg}
</svg>`;
}

function buildThumbnailSvg(title: string, dateStr: string, storyCount: number): string {
  const lines = wrapLines(title.replace(/^Dev News \([^)]+\):\s*/i, ''), 24, 3);
  const startY = lines.length <= 2 ? 270 : 225;
  const textSvg = lines
    .map(
      (line, idx) =>
        `<text x="90" y="${startY + idx * 96}" fill="#FFFFFF" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="78" font-weight="700">${escapeXml(line)}</text>`,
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
  const safeText = text.replace(/['"`\\:;]/g, ' ').replace(/\s+/g, ' ').trim();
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
      const paddedDuration = Number((rawDuration + 0.65).toFixed(2));
      totalDuration += paddedDuration;
      updatedSegments.push({ ...seg, durationSec: paddedDuration });

      const svgPath = path.join(workDir, `slide_${i}.svg`);
      const pngPath = path.join(workDir, `slide_${i}.png`);
      fs.writeFileSync(svgPath, buildSlideSvg(seg, totalStories, dateStr), 'utf8');

      // Render crisp 1920x1080 PNG from SVG via ffmpeg librsvg
      await execFileAsync('ffmpeg', ['-y', '-i', svgPath, pngPath, '-loglevel', 'error']);

      // Render individual segment video with subtle ambient pad and clean fade
      const segMp4Path = path.join(workDir, `seg_${i}.mp4`);
      onProgress?.(
        'rendering_video',
        65 + Math.round((i / script.segments.length) * 20),
        `Encoding 1080p segment ${i + 1}/${script.segments.length}`,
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
        `[0:v]scale=1920:1080,fade=t=in:st=0:d=0.25,fade=t=out:st=${Math.max(0.3, paddedDuration - 0.25)}:d=0.25[v];[1:a]aresample=44100,apad=pad_dur=0.65,atrim=0:${paddedDuration}[voice];[2:a]afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(0.4, paddedDuration - 0.4)}:d=0.4[bed];[voice][bed]amix=inputs=2:duration=first:dropout_transition=0[a]`,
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

    // 2. Concatenate all segments into final faststart 1080p MP4
    onProgress?.('rendering_video', 88, 'Assembling final 1080p MP4 master...');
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

    // 3. Generate 1280x720 JPG YouTube thumbnail
    const thumbSvgPath = path.join(workDir, 'thumb.svg');
    const thumbnailFilename = `thumb_${episodeId}.jpg`;
    const finalThumbPath = path.resolve(VIDEOS_DIR, thumbnailFilename);
    fs.writeFileSync(
      thumbSvgPath,
      buildThumbnailSvg(script.youtubeTitle, dateStr, totalStories),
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
