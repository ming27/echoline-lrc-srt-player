export type SubtitleFormat = "lrc" | "srt" | "vtt";

export interface SubtitleCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
}

const LRC_TIMESTAMP_REGEX = /\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
const SRT_TIMING_REGEX =
  /^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})(.*)$/;
const VTT_TIMING_REGEX =
  /^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})(.*)$/;

let nextCueUid = 1;
export function createCueId(): string {
  nextCueUid += 1;
  return `cue-${nextCueUid}`;
}

export function detectSubtitleFormat(filename: string, content: string): SubtitleFormat {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith(".vtt")) return "vtt";
  if (lower.endsWith(".srt")) return "srt";
  if (lower.endsWith(".lrc")) return "lrc";
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (/^\s*WEBVTT(?:\s|$)/.test(normalized)) return "vtt";
  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    if (SRT_TIMING_REGEX.test(trimmed)) return "srt";
    if (VTT_TIMING_REGEX.test(trimmed)) return "vtt";
  }
  return "lrc";
}

function parseSrtDuration(
  hoursRaw: string,
  minutesRaw: string,
  secondsRaw: string,
  millisRaw: string
): number | null {
  const hours = Number.parseInt(hoursRaw, 10);
  const minutes = Number.parseInt(minutesRaw, 10);
  const seconds = Number.parseInt(secondsRaw, 10);
  if (Number.isNaN(hours) || Number.isNaN(minutes) || Number.isNaN(seconds)) return null;
  if (minutes >= 60 || seconds >= 60) return null;
  const millis = Number.parseInt(millisRaw.padEnd(3, "0").slice(0, 3), 10);
  if (Number.isNaN(millis)) return null;
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
}

function parseLrcTimestampMatch(match: RegExpMatchArray): number | null {
  const minutes = Number.parseInt(match[1] ?? "", 10);
  const seconds = Number.parseInt(match[2] ?? "", 10);
  if (Number.isNaN(minutes) || Number.isNaN(seconds) || seconds > 59) return null;
  const fraction = match[3];
  const millis =
    fraction == null ? 0 : Number.parseInt(fraction.padEnd(3, "0").slice(0, 3), 10);
  if (Number.isNaN(millis)) return null;
  return (minutes * 60 + seconds) * 1000 + millis;
}

export function parseSrt(content: string): SubtitleCue[] {
  const normalized = content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const blocks = normalized.split(/\n[ \t]*\n+/);
  const entries: Array<{ startMs: number; endMs: number; text: string; order: number }> = [];

  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const lines = blocks[blockIndex].split("\n");
    const timingIndex = lines.findIndex((line) => SRT_TIMING_REGEX.test(line.trim()));
    if (timingIndex < 0) continue;
    const match = lines[timingIndex].trim().match(SRT_TIMING_REGEX);
    if (!match) continue;

    const startMs = parseSrtDuration(match[1], match[2], match[3], match[4]);
    const endMs = parseSrtDuration(match[5], match[6], match[7], match[8]);
    if (startMs == null || endMs == null || endMs <= startMs) continue;

    const text = lines
      .slice(timingIndex + 1)
      .join("\n")
      .replace(/\n+$/, "");

    entries.push({ startMs, endMs, text, order: blockIndex });
  }

  entries.sort((a, b) => a.startMs - b.startMs || a.order - b.order);

  return entries.map((entry) => ({
    id: createCueId(),
    startMs: entry.startMs,
    endMs: entry.endMs,
    text: entry.text
  }));
}

export function parseVtt(content: string): SubtitleCue[] {
  const normalized = content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const blocks = normalized.split(/\n[ \t]*\n+/);
  const entries: Array<{ startMs: number; endMs: number; text: string; order: number }> = [];

  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const rawBlock = blocks[blockIndex].trim();
    if (
      !rawBlock ||
      rawBlock.startsWith("WEBVTT") ||
      rawBlock.startsWith("NOTE") ||
      rawBlock.startsWith("STYLE") ||
      rawBlock.startsWith("REGION")
    ) {
      continue;
    }
    const lines = blocks[blockIndex].split("\n");
    const timingIndex = lines.findIndex((line) => VTT_TIMING_REGEX.test(line.trim()));
    if (timingIndex < 0) continue;
    const match = lines[timingIndex].trim().match(VTT_TIMING_REGEX);
    if (!match) continue;

    const startMs = parseSrtDuration(match[1] ?? "0", match[2], match[3], match[4]);
    const endMs = parseSrtDuration(match[5] ?? "0", match[6], match[7], match[8]);
    if (startMs == null || endMs == null || endMs <= startMs) continue;

    const text = lines
      .slice(timingIndex + 1)
      .join("\n")
      .replace(/<\/?(?:c|i|b|u|v|lang|ruby|rt)(?:\.[^>\s]+)?[^>]*>/g, "")
      .replace(/\n+$/, "");

    entries.push({ startMs, endMs, text, order: blockIndex });
  }

  entries.sort((a, b) => a.startMs - b.startMs || a.order - b.order);

  return entries.map((entry) => ({
    id: createCueId(),
    startMs: entry.startMs,
    endMs: entry.endMs,
    text: entry.text
  }));
}

export function parseLrc(content: string, audioDurationMs = 0): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, "");
  const rawLines = normalized.split(/\r?\n/);
  const entries: Array<{ startMs: number; text: string; lineIndex: number; tsIndex: number }> = [];

  for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex += 1) {
    const rawLine = rawLines[lineIndex];
    const matches = Array.from(rawLine.matchAll(LRC_TIMESTAMP_REGEX));
    if (matches.length === 0) continue;

    const text = rawLine.replace(LRC_TIMESTAMP_REGEX, "").trim();
    for (let tsIndex = 0; tsIndex < matches.length; tsIndex += 1) {
      const startMs = parseLrcTimestampMatch(matches[tsIndex]);
      if (startMs == null) continue;
      entries.push({ startMs, text, lineIndex, tsIndex });
    }
  }

  entries.sort(
    (a, b) => a.startMs - b.startMs || a.lineIndex - b.lineIndex || a.tsIndex - b.tsIndex
  );

  return entries.map((entry, index) => {
    const nextStart = index < entries.length - 1 ? entries[index + 1].startMs : 0;
    let endMs: number;
    if (index < entries.length - 1) {
      endMs = Math.max(nextStart, entry.startMs + 500);
    } else if (audioDurationMs > entry.startMs) {
      endMs = audioDurationMs;
    } else {
      endMs = entry.startMs + 3000;
    }
    return {
      id: createCueId(),
      startMs: entry.startMs,
      endMs,
      text: entry.text
    };
  });
}

export function parseSubtitles(
  content: string,
  preferredFormat?: SubtitleFormat,
  filename = "",
  audioDurationMs = 0
): { format: SubtitleFormat; cues: SubtitleCue[] } {
  const format = preferredFormat ?? detectSubtitleFormat(filename, content);
  const cues =
    format === "vtt"
      ? parseVtt(content)
      : format === "srt"
      ? parseSrt(content)
      : parseLrc(content, audioDurationMs);
  return { format, cues };
}

export function formatLrcTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const minutes = String(Math.floor(safe / 60000)).padStart(2, "0");
  const seconds = String(Math.floor((safe % 60000) / 1000)).padStart(2, "0");
  const millis = String(safe % 1000).padStart(3, "0");
  return `[${minutes}:${seconds}.${millis}]`;
}

export function formatSrtTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = String(Math.floor(safe / 3600000)).padStart(2, "0");
  const minutes = String(Math.floor((safe % 3600000) / 60000)).padStart(2, "0");
  const seconds = String(Math.floor((safe % 60000) / 1000)).padStart(2, "0");
  const millis = String(safe % 1000).padStart(3, "0");
  return `${hours}:${minutes}:${seconds},${millis}`;
}

export function formatVttTimestamp(ms: number): string {
  return formatSrtTimestamp(ms).replace(",", ".");
}

export function formatDisplayTime(ms: number, includeHours = false): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3600000);
  const minutes = Math.floor((safe % 3600000) / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  if (includeHours || hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(
      seconds
    ).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(
    millis
  ).padStart(3, "0")}`;
}

export function parseFlexibleTimestamp(raw: string): number | null {
  const cleaned = raw.trim().replace(/^\[/, "").replace(/\]$/, "");
  const hms = cleaned.match(/^(\d+):(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (hms) {
    const h = Number.parseInt(hms[1], 10);
    const m = Number.parseInt(hms[2], 10);
    const s = Number.parseInt(hms[3], 10);
    if (m >= 60 || s >= 60) return null;
    const ms = hms[4] ? Number.parseInt(hms[4].padEnd(3, "0").slice(0, 3), 10) : 0;
    return ((h * 60 + m) * 60 + s) * 1000 + ms;
  }
  const msMatch = cleaned.match(/^(\d{1,3}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (msMatch) {
    const m = Number.parseInt(msMatch[1], 10);
    const s = Number.parseInt(msMatch[2], 10);
    if (s >= 60) return null;
    const ms = msMatch[3] ? Number.parseInt(msMatch[3].padEnd(3, "0").slice(0, 3), 10) : 0;
    return (m * 60 + s) * 1000 + ms;
  }
  const secOnly = cleaned.match(/^(\d+(?:\.\d+)?)$/);
  if (secOnly) {
    return Math.round(Number.parseFloat(secOnly[1]) * 1000);
  }
  return null;
}

export function serializeLrc(cues: SubtitleCue[]): string {
  const sorted = [...cues].sort((a, b) => a.startMs - b.startMs);
  const outLines: string[] = [];
  for (const cue of sorted) {
    const ts = formatLrcTimestamp(cue.startMs);
    const parts = cue.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (parts.length === 0) {
      outLines.push(ts);
    } else {
      for (const part of parts) {
        outLines.push(`${ts}${part}`);
      }
    }
  }
  return outLines.join("\n") + (outLines.length > 0 ? "\n" : "");
}

export function serializeSrt(cues: SubtitleCue[]): string {
  const sorted = [...cues].sort((a, b) => a.startMs - b.startMs);
  return (
    sorted
      .map((cue, index) => {
        const startMs = Math.max(0, Math.round(cue.startMs));
        const nextStart = index < sorted.length - 1 ? sorted[index + 1].startMs : startMs + 3000;
        const rawEnd = cue.endMs > startMs ? cue.endMs : Math.max(nextStart, startMs + 1500);
        const endMs = Math.max(startMs + 200, Math.round(rawEnd));
        return `${index + 1}\n${formatSrtTimestamp(startMs)} --> ${formatSrtTimestamp(
          endMs
        )}\n${cue.text}`;
      })
      .join("\n\n") + (sorted.length > 0 ? "\n" : "")
  );
}

export function serializeVtt(cues: SubtitleCue[]): string {
  const sorted = [...cues].sort((a, b) => a.startMs - b.startMs);
  if (sorted.length === 0) return "";
  const body = sorted
    .map((cue, index) => {
      const startMs = Math.max(0, Math.round(cue.startMs));
      const nextStart = index < sorted.length - 1 ? sorted[index + 1].startMs : startMs + 3000;
      const rawEnd = cue.endMs > startMs ? cue.endMs : Math.max(nextStart, startMs + 1500);
      const endMs = Math.max(startMs + 200, Math.round(rawEnd));
      return `${formatVttTimestamp(startMs)} --> ${formatVttTimestamp(endMs)}\n${cue.text}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}

export function serializeSubtitles(cues: SubtitleCue[], format: SubtitleFormat): string {
  if (format === "vtt") return serializeVtt(cues);
  return format === "srt" ? serializeSrt(cues) : serializeLrc(cues);
}

export function serializePlainText(cues: SubtitleCue[]): string {
  const sorted = [...cues].sort((a, b) => a.startMs - b.startMs);
  const lines = sorted.map((cue) => cue.text.trim()).filter((line) => line.length > 0);
  return lines.join("\n") + (lines.length > 0 ? "\n" : "");
}

export function shiftCues(cues: SubtitleCue[], deltaMs: number): SubtitleCue[] {
  if (deltaMs === 0) return cues;
  return cues.map((cue) => {
    const duration = Math.max(200, cue.endMs - cue.startMs);
    const nextStart = Math.max(0, Math.round(cue.startMs + deltaMs));
    const nextEnd = Math.max(nextStart + duration, Math.round(cue.endMs + deltaMs));
    return {
      ...cue,
      startMs: nextStart,
      endMs: nextEnd
    };
  });
}

export function normalizeCuesEndTimes(
  cues: SubtitleCue[],
  format: SubtitleFormat,
  audioDurationMs = 0
): SubtitleCue[] {
  const sorted = [...cues].sort((a, b) => a.startMs - b.startMs);
  if (format === "srt" || format === "vtt") {
    return sorted.map((cue) => ({
      ...cue,
      endMs: cue.endMs > cue.startMs ? cue.endMs : cue.startMs + 2000
    }));
  }
  return sorted.map((cue, index) => {
    const nextStart = index < sorted.length - 1 ? sorted[index + 1].startMs : 0;
    let endMs: number;
    if (index < sorted.length - 1) {
      endMs = Math.max(nextStart, cue.startMs + 500);
    } else if (audioDurationMs > cue.startMs) {
      endMs = audioDurationMs;
    } else {
      endMs = Math.max(cue.endMs, cue.startMs + 3000);
    }
    return { ...cue, endMs };
  });
}

export function findActiveCueIndex(
  cues: SubtitleCue[],
  currentMs: number,
  format: SubtitleFormat
): number {
  if (cues.length === 0) return -1;
  if (format === "srt" || format === "vtt") {
    for (let i = 0; i < cues.length; i += 1) {
      if (currentMs >= cues[i].startMs && currentMs < cues[i].endMs) {
        return i;
      }
    }
    return -1;
  }
  let active = -1;
  for (let i = 0; i < cues.length; i += 1) {
    if (currentMs >= cues[i].startMs) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}

export const SAMPLE_LRC = `[00:00.000]Welcome to EchoLine — your LRC & SRT subtitle player.
[00:04.200]Load any local audio file with an LRC or SRT subtitle file.
[00:09.100]Click any sentence to jump directly and repeat it until it clicks.
[00:14.400]Need quick fixes? Edit text, stamp timestamps, or shift timing in one click.`;

export const SAMPLE_SRT = `1
00:00:00,000 --> 00:00:04,000
Welcome to EchoLine — your LRC & SRT subtitle player.
Multi-line SRT cues are fully supported.

2
00:00:04,200 --> 00:00:08,900
Load local audio alongside any .srt or .lrc file right in your browser.

3
00:00:09,100 --> 00:00:14,200
Click a sentence to jump, loop the active cue, or fine-tune start and end times.

4
00:00:14,400 --> 00:00:19,500
Export cleanly to .srt or convert between SRT and LRC anytime.`;

export const SAMPLE_VTT = `WEBVTT

00:00:00.000 --> 00:00:04.000
Welcome to EchoLine — your browser-local subtitle toolkit.

00:00:04.200 --> 00:00:08.900
Convert WebVTT (.vtt) to SubRip (.srt) or shift all timestamps in milliseconds.

00:00:09.100 --> 00:00:14.200
Everything runs locally inside your browser with zero file uploads.

00:00:14.400 --> 00:00:19.500
Download clean .srt, .vtt, or .lrc files instantly.`;
