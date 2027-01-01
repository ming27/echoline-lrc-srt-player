import type { SubtitleCue } from "@/lib/subtitles/parser";

export interface SubtitleAlignmentResult {
  cues: SubtitleCue[];
  totalLines: number;
  matchedLines: number;
  interpolatedLines: number;
  matchRatio: number;
  bandClipped: boolean;
  isReliable: boolean;
}

interface TimedChar {
  codeUnit: number;
  startMs: number;
  endMs: number;
}

interface Anchor {
  refIndex: number;
  whisperIndex: number;
}

interface LineDraft {
  id: string;
  text: string;
  charCount: number;
  startMs?: number;
  endMs?: number;
  anchored: boolean;
}

const MIN_LINE_DURATION_MS = 200;
const MAX_DP_CELLS = 3_500_000;
export const MIN_RELIABLE_MATCH_RATIO = 0.3;

export function detectLanguageFromCues(cues: SubtitleCue[]): string | null {
  let cjk = 0;
  let kana = 0;
  let hangul = 0;
  let latin = 0;
  for (const c of cues) {
    for (let i = 0; i < c.text.length; i += 1) {
      const code = c.text.charCodeAt(i);
      if ((code >= 0x3040 && code <= 0x309f) || (code >= 0x30a0 && code <= 0x30ff)) {
        kana += 1;
      } else if (code >= 0xac00 && code <= 0xd7af) {
        hangul += 1;
      } else if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) {
        cjk += 1;
      } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
        latin += 1;
      }
    }
  }
  if (kana >= 4) return "ja";
  if (hangul >= 4) return "ko";
  if (cjk >= 4 && cjk * 2 >= latin) return "zh";
  if (latin >= 12 && cjk < 4) return "en";
  return null;
}

/**
 * 浏览器端离线文本对齐器：
 * 100% 保留用户已导入字幕的原始文本，利用本地 Whisper 识别出的带时间戳片段，
 * 通过「罕见 k-gram + LIS 锚点引导 + 带状 Needleman-Wunsch 动态规划 + 漏听句线性插值」
 * 校准每句字幕的开始与结束时间。
 */
export function alignSubtitlesWithWhisper({
  existingCues,
  whisperCues,
  audioDurationMs
}: {
  existingCues: SubtitleCue[];
  whisperCues: SubtitleCue[];
  audioDurationMs?: number;
}): SubtitleAlignmentResult {
  if (existingCues.length === 0) {
    return {
      cues: [],
      totalLines: 0,
      matchedLines: 0,
      interpolatedLines: 0,
      matchRatio: 0,
      bandClipped: false,
      isReliable: false
    };
  }

  const whisperChars = buildWhisperCharStream(whisperCues, audioDurationMs);
  if (whisperChars.length === 0) {
    return {
      cues: existingCues.map((c) => ({ ...c })),
      totalLines: existingCues.length,
      matchedLines: 0,
      interpolatedLines: existingCues.length,
      matchRatio: 0,
      bandClipped: false,
      isReliable: false
    };
  }

  const refChars: number[] = [];
  const refRanges: Array<[number, number]> = [];
  for (const cue of existingCues) {
    const startOffset = refChars.length;
    appendNormalizedCodeUnits(cue.text, refChars);
    refRanges.push([startOffset, refChars.length]);
  }

  const refToWhisper = new Int32Array(refChars.length).fill(-1);
  let bandClipped = false;
  if (refChars.length > 0) {
    const whisperCodeUnits = new Int32Array(whisperChars.length);
    for (let i = 0; i < whisperChars.length; i += 1) {
      whisperCodeUnits[i] = whisperChars[i].codeUnit;
    }

    const anchors = findMonotonicAnchors(refChars, whisperCodeUnits);
    let prevR = 0;
    let prevW = 0;
    for (const anchor of anchors) {
      if (
        alignBlock(
          refChars,
          whisperCodeUnits,
          prevR,
          anchor.refIndex,
          prevW,
          anchor.whisperIndex,
          refToWhisper
        )
      ) {
        bandClipped = true;
      }
      refToWhisper[anchor.refIndex] = anchor.whisperIndex;
      prevR = anchor.refIndex + 1;
      prevW = anchor.whisperIndex + 1;
    }
    if (
      alignBlock(
        refChars,
        whisperCodeUnits,
        prevR,
        refChars.length,
        prevW,
        whisperCodeUnits.length,
        refToWhisper
      )
    ) {
      bandClipped = true;
    }
  }

  const drafts: LineDraft[] = [];
  let matchedLines = 0;
  let lastAnchoredEndMs = 0;
  for (let i = 0; i < existingCues.length; i += 1) {
    const cue = existingCues[i];
    const [rStart, rEnd] = refRanges[i];
    const lineLen = rEnd - rStart;
    const draft: LineDraft = {
      id: cue.id,
      text: cue.text,
      charCount: lineLen,
      anchored: false
    };

    if (lineLen > 0) {
      let firstMatchedR = -1;
      let lastMatchedR = -1;
      let matchedCount = 0;
      for (let r = rStart; r < rEnd; r += 1) {
        if (refToWhisper[r] >= 0) {
          if (firstMatchedR < 0) firstMatchedR = r;
          lastMatchedR = r;
          matchedCount += 1;
        }
      }

      const matchRatio = matchedCount / lineLen;
      const isConfident =
        lineLen === 1
          ? matchedCount === 1
          : matchedCount > 0 && (matchedCount >= 2 || matchRatio >= 0.5);

      if (isConfident) {
        const firstW = refToWhisper[firstMatchedR];
        const lastW = refToWhisper[lastMatchedR];
        const matchedSpanChars = Math.max(1, lastMatchedR - firstMatchedR + 1);
        const matchedSpanMs =
          whisperChars[lastW].endMs - whisperChars[firstW].startMs;
        const defaultMsPerChar = containsCjk(cue.text) ? 180 : 95;
        const msPerChar =
          matchedSpanChars >= 3 && matchedSpanMs > 0
            ? clamp(matchedSpanMs / matchedSpanChars, 40, 350)
            : defaultMsPerChar;

        const prefixUnmatched = firstMatchedR - rStart;
        const suffixUnmatched = rEnd - 1 - lastMatchedR;

        const rawStart = Math.round(
          whisperChars[firstW].startMs - prefixUnmatched * msPerChar
        );
        const estStart = Math.max(
          lastAnchoredEndMs > 0
            ? Math.min(lastAnchoredEndMs, whisperChars[firstW].startMs)
            : 0,
          Math.max(0, rawStart)
        );
        const estEnd = Math.max(
          estStart + MIN_LINE_DURATION_MS,
          Math.round(whisperChars[lastW].endMs + suffixUnmatched * msPerChar)
        );

        draft.startMs = estStart;
        draft.endMs = estEnd;
        draft.anchored = true;
        lastAnchoredEndMs = estEnd;
        matchedLines += 1;
      }
    }
    drafts.push(draft);
  }

  const overallRatio = matchedLines / existingCues.length;
  if (
    matchedLines === 0 ||
    overallRatio < MIN_RELIABLE_MATCH_RATIO ||
    bandClipped
  ) {
    return {
      cues: existingCues.map((c) => ({ ...c })),
      totalLines: existingCues.length,
      matchedLines,
      interpolatedLines: existingCues.length - matchedLines,
      matchRatio: overallRatio,
      bandClipped,
      isReliable: false
    };
  }

  const maxAudioMs = Math.max(
    audioDurationMs ?? 0,
    whisperChars[whisperChars.length - 1].endMs
  );
  let idx = 0;
  while (idx < drafts.length) {
    if (drafts[idx].anchored) {
      idx += 1;
      continue;
    }
    const runStart = idx;
    while (idx < drafts.length && !drafts[idx].anchored) {
      idx += 1;
    }
    const runEnd = idx;

    const leftMs = runStart > 0 ? drafts[runStart - 1].endMs ?? 0 : 0;
    const rightMs =
      runEnd < drafts.length ? drafts[runEnd].startMs ?? maxAudioMs : maxAudioMs;

    let totalWeight = 0;
    for (let k = runStart; k < runEnd; k += 1) {
      totalWeight += Math.max(1, drafts[k].charCount);
    }

    const availableMs = rightMs - leftMs;
    const effectiveSpanMs =
      availableMs >= (runEnd - runStart) * MIN_LINE_DURATION_MS
        ? availableMs
        : Math.max((runEnd - runStart) * MIN_LINE_DURATION_MS, totalWeight * 140);

    let cursorMs = leftMs;
    for (let k = runStart; k < runEnd; k += 1) {
      const w = Math.max(1, drafts[k].charCount);
      const segMs = effectiveSpanMs * (w / totalWeight);
      const sMs = Math.round(cursorMs);
      const eMs = Math.max(sMs + MIN_LINE_DURATION_MS, Math.round(cursorMs + segMs));
      drafts[k].startMs = sMs;
      drafts[k].endMs = eMs;
      cursorMs += segMs;
    }
  }

  for (let i = 0; i < drafts.length; i += 1) {
    let sMs = Math.max(0, drafts[i].startMs ?? 0);
    let eMs = Math.max(sMs + MIN_LINE_DURATION_MS, drafts[i].endMs ?? sMs + 1500);
    if (i > 0) {
      const prevStart = drafts[i - 1].startMs!;
      if (sMs < prevStart) sMs = prevStart;
      if (eMs < sMs + MIN_LINE_DURATION_MS) eMs = sMs + MIN_LINE_DURATION_MS;
    }
    drafts[i].startMs = sMs;
    drafts[i].endMs = eMs;
  }

  for (let i = 0; i + 1 < drafts.length; i += 1) {
    const nextStart = drafts[i + 1].startMs!;
    if (
      drafts[i].endMs! > nextStart &&
      nextStart >= drafts[i].startMs! + MIN_LINE_DURATION_MS
    ) {
      drafts[i].endMs = nextStart;
    }
  }

  return {
    cues: drafts.map((d) => ({
      id: d.id,
      startMs: d.startMs!,
      endMs: d.endMs!,
      text: d.text
    })),
    totalLines: existingCues.length,
    matchedLines,
    interpolatedLines: existingCues.length - matchedLines,
    matchRatio: overallRatio,
    bandClipped: false,
    isReliable: true
  };
}

function buildWhisperCharStream(
  cues: SubtitleCue[],
  audioDurationMs?: number
): TimedChar[] {
  const result: TimedChar[] = [];
  for (let i = 0; i < cues.length; i += 1) {
    const seg = cues[i];
    const chars: number[] = [];
    appendNormalizedCodeUnits(seg.text, chars);
    if (chars.length === 0) continue;

    const startMs = Math.max(0, Math.round(seg.startMs));
    let endMs: number;
    if (seg.endMs > startMs) {
      endMs = Math.round(seg.endMs);
    } else if (i + 1 < cues.length && cues[i + 1].startMs > startMs) {
      const nextStart = Math.round(cues[i + 1].startMs);
      const capped = startMs + Math.max(2000, chars.length * 220);
      endMs = Math.min(nextStart, capped);
    } else {
      const fallback = startMs + Math.max(1500, chars.length * 160);
      endMs =
        audioDurationMs && audioDurationMs > startMs
          ? Math.min(Math.round(audioDurationMs), fallback)
          : fallback;
    }
    if (endMs <= startMs) {
      endMs = startMs + Math.max(200, chars.length * 100);
    }

    const span = endMs - startMs;
    const count = chars.length;
    for (let j = 0; j < count; j += 1) {
      const cStart = startMs + Math.floor((span * j) / count);
      const cEnd = Math.max(cStart + 1, startMs + Math.floor((span * (j + 1)) / count));
      result.push({ codeUnit: chars[j], startMs: cStart, endMs: cEnd });
    }
  }
  return result;
}

function appendNormalizedCodeUnits(text: string, out: number[]): void {
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code === undefined) continue;
    if (code >= 0x41 && code <= 0x5a) {
      out.push(code + 32);
    } else if ((code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39)) {
      out.push(code);
    } else if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x309f) ||
      (code >= 0x30a0 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      out.push(code);
    } else if (code >= 0x00c0 && code <= 0x024f) {
      out.push(ch.toLowerCase().codePointAt(0) ?? code);
    }
  }
}

function containsCjk(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      return true;
    }
  }
  return false;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function ngramHash(data: ArrayLike<number>, offset: number, k: number): number {
  let h = 2166136261;
  for (let i = 0; i < k; i += 1) {
    h = (Math.imul(h ^ data[offset + i], 16777619) >>> 0) & 0x7fffffff;
  }
  return h;
}

function ngramEquals(
  a: ArrayLike<number>,
  aOff: number,
  b: ArrayLike<number>,
  bOff: number,
  k: number
): boolean {
  for (let i = 0; i < k; i += 1) {
    if (a[aOff + i] !== b[bOff + i]) return false;
  }
  return true;
}

function findMonotonicAnchors(
  refChars: number[],
  whisperChars: Int32Array
): Anchor[] {
  const k = refChars.length >= 40 && whisperChars.length >= 40 ? 5 : 3;
  if (refChars.length < k || whisperChars.length < k) return [];

  const whisperIndex = new Map<number, number[]>();
  for (let w = 0; w <= whisperChars.length - k; w += 1) {
    const h = ngramHash(whisperChars, w, k);
    const list = whisperIndex.get(h);
    if (!list) {
      whisperIndex.set(h, [w]);
    } else if (list.length <= 4) {
      list.push(w);
    }
  }

  const refCounts = new Map<number, number>();
  for (let r = 0; r <= refChars.length - k; r += 1) {
    const h = ngramHash(refChars, r, k);
    refCounts.set(h, (refCounts.get(h) ?? 0) + 1);
  }

  const candidates: Anchor[] = [];
  for (let r = 0; r <= refChars.length - k; r += 1) {
    const h = ngramHash(refChars, r, k);
    if ((refCounts.get(h) ?? 0) > 3) continue;
    const wList = whisperIndex.get(h);
    if (!wList || wList.length > 3) continue;
    for (const w of wList) {
      if (ngramEquals(refChars, r, whisperChars, w, k)) {
        candidates.push({ refIndex: r, whisperIndex: w });
      }
    }
  }

  if (candidates.length === 0) return [];

  candidates.sort((a, b) =>
    a.refIndex !== b.refIndex
      ? a.refIndex - b.refIndex
      : b.whisperIndex - a.whisperIndex
  );

  const n = candidates.length;
  const tails = new Int32Array(n);
  const tailIdx = new Int32Array(n);
  const prev = new Int32Array(n).fill(-1);
  let len = 0;

  for (let i = 0; i < n; i += 1) {
    const w = candidates[i].whisperIndex;
    let lo = 0;
    let hi = len;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < w) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    tails[lo] = w;
    tailIdx[lo] = i;
    if (lo > 0) prev[i] = tailIdx[lo - 1];
    if (lo === len) len += 1;
  }

  const rawAnchors: Anchor[] = [];
  let cur = tailIdx[len - 1];
  while (cur >= 0) {
    rawAnchors.push(candidates[cur]);
    cur = prev[cur];
  }
  rawAnchors.reverse();

  const filtered: Anchor[] = [];
  let lastR = -1;
  let lastW = -1;
  for (const a of rawAnchors) {
    if (a.refIndex > lastR && a.whisperIndex > lastW) {
      if (
        filtered.length === 0 ||
        a.refIndex - lastR >= k ||
        a.whisperIndex - lastW >= k
      ) {
        filtered.push(a);
        lastR = a.refIndex;
        lastW = a.whisperIndex;
      }
    }
  }
  return filtered;
}

function alignBlock(
  refChars: number[],
  whisperChars: Int32Array,
  rStart: number,
  rEnd: number,
  wStart: number,
  wEnd: number,
  refToWhisper: Int32Array
): boolean {
  const dr = rEnd - rStart;
  const dw = wEnd - wStart;
  if (dr <= 0 || dw <= 0) return false;

  const lengthDiff = Math.abs(dr - dw);
  let band = Math.max(48, lengthDiff + 48);
  const maxBand = Math.max(16, Math.floor((Math.floor(MAX_DP_CELLS / (dr + 1)) - 1) / 2));
  if (band > maxBand) {
    band = maxBand;
    if (lengthDiff > band) {
      return true;
    }
  }

  const width = 2 * band + 1;
  const rows = dr + 1;
  const NEG_INF = -1_000_000_000;

  const trace = new Uint8Array(rows * width);
  let prevRow = new Int32Array(width).fill(NEG_INF);
  let currRow = new Int32Array(width);

  const center = (i: number) => Math.floor((i * dw) / dr);

  for (let d = 0; d <= Math.min(band, dw); d += 1) {
    prevRow[d + band] = -d;
    trace[d + band] = 2;
  }

  for (let i = 1; i <= dr; i += 1) {
    currRow.fill(NEG_INF);
    const cPrev = center(i - 1);
    const cCurr = center(i);
    const jMin = Math.max(0, cCurr - band);
    const jMax = Math.min(dw, cCurr + band);
    const rowOffset = i * width;
    const rCh = refChars[rStart + i - 1];

    for (let j = jMin; j <= jMax; j += 1) {
      const col = j - cCurr + band;
      let best = NEG_INF;
      let dir = 0;

      if (j > 0) {
        const prevColDiag = j - 1 - cPrev + band;
        if (prevColDiag >= 0 && prevColDiag < width) {
          const prevVal = prevRow[prevColDiag];
          if (prevVal > NEG_INF) {
            best = prevVal + (rCh === whisperChars[wStart + j - 1] ? 2 : -1);
            dir = 0;
          }
        }
      }

      const prevColUp = j - cPrev + band;
      if (prevColUp >= 0 && prevColUp < width) {
        const prevVal = prevRow[prevColUp];
        if (prevVal > NEG_INF && prevVal - 1 > best) {
          best = prevVal - 1;
          dir = 1;
        }
      }

      if (j > jMin) {
        const leftVal = currRow[col - 1];
        if (leftVal > NEG_INF && leftVal - 1 > best) {
          best = leftVal - 1;
          dir = 2;
        }
      }

      currRow[col] = best;
      trace[rowOffset + col] = dir;
    }

    const tmp = prevRow;
    prevRow = currRow;
    currRow = tmp;
  }

  let i = dr;
  let j = dw;
  const endCol = j - center(i) + band;
  if (endCol < 0 || endCol >= width || prevRow[endCol] <= NEG_INF) {
    let bestCol = -1;
    let bestScore = NEG_INF;
    for (let c = 0; c < width; c += 1) {
      if (prevRow[c] > bestScore) {
        bestScore = prevRow[c];
        bestCol = c;
      }
    }
    if (bestCol < 0) return false;
    j = clamp(bestCol - band + center(i), 0, dw);
  }

  while (i > 0 || j > 0) {
    const cCurr = center(i);
    const col = j - cCurr + band;
    if (col < 0 || col >= width) break;
    const dir = trace[i * width + col];
    if (i > 0 && j > 0 && dir === 0) {
      if (refChars[rStart + i - 1] === whisperChars[wStart + j - 1]) {
        refToWhisper[rStart + i - 1] = wStart + j - 1;
      }
      i -= 1;
      j -= 1;
    } else if (i > 0 && (dir === 1 || j === 0)) {
      i -= 1;
    } else if (j > 0) {
      j -= 1;
    } else {
      break;
    }
  }
  return false;
}
