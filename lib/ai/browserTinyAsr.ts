import { createCueId, type SubtitleCue } from "@/lib/subtitles/parser";

export type WebAsrEngine = "tinyasr" | "whisper";

export interface TinyAsrProgressEvent {
  stage: "decoding" | "loading" | "transcribing";
  percent: number;
  durationMs?: number;
  detectedLanguage?: string;
}

interface TinyAsrWord {
  text: string;
  start?: number;
  end?: number;
  join?: boolean;
}

interface TinyAsrWorkerMessage {
  type: "status" | "progress" | "words" | "done" | "error";
  id: number;
  status?: "loading" | "transcribing";
  stage?: "loading" | "transcribing";
  percent?: number;
  progress?: number;
  words?: TinyAsrWord[];
  language?: string;
  modelFile?: string;
  error?: string;
}

const TINYASR_CACHE_NAME = "echoline-tinyasr-cache-v1";
const TINYASR_CACHED_STORAGE_PREFIX = "echoline_tinyasr_cached_v1:";

const LANG_TO_MODEL_FILE: Record<string, string> = {
  en: "en-ru-uk.tzf.gz",
  zh: "zh.tzf.gz",
  ja: "ja.tzf.gz",
  ko: "ko.tzf.gz",
  es: "en-es-it-pt.tzf.gz",
  fr: "fr-de.tzf.gz",
  de: "fr-de.tzf.gz"
};

export function getTinyAsrModelFile(language: string): string {
  return LANG_TO_MODEL_FILE[language] ?? "en-ru-uk.tzf.gz";
}

export function getTinyAsrModelCachedSync(language: string = "en"): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (language === "auto") {
      return (
        window.localStorage.getItem(`${TINYASR_CACHED_STORAGE_PREFIX}en-ru-uk.tzf.gz`) === "1" ||
        window.localStorage.getItem(`${TINYASR_CACHED_STORAGE_PREFIX}zh.tzf.gz`) === "1"
      );
    }
    const file = getTinyAsrModelFile(language);
    return window.localStorage.getItem(`${TINYASR_CACHED_STORAGE_PREFIX}${file}`) === "1";
  } catch {
    return false;
  }
}

export function markTinyAsrModelCached(modelFile: string): void {
  if (typeof window === "undefined" || !modelFile) return;
  try {
    window.localStorage.setItem(`${TINYASR_CACHED_STORAGE_PREFIX}${modelFile}`, "1");
  } catch {
    // ignore
  }
}

export async function isTinyAsrModelCached(language: string = "en"): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    if ("caches" in window) {
      const cache = await window.caches.open(TINYASR_CACHE_NAME);
      const keys = await cache.keys();
      const urls = keys.map((req) => req.url);
      if (language === "auto") {
        const hasAny = urls.some((u) => u.endsWith(".tzf.gz"));
        return hasAny;
      }
      const file = getTinyAsrModelFile(language);
      const cached = urls.some((u) => u.includes(file));
      try {
        if (cached) {
          window.localStorage.setItem(`${TINYASR_CACHED_STORAGE_PREFIX}${file}`, "1");
        } else {
          window.localStorage.removeItem(`${TINYASR_CACHED_STORAGE_PREFIX}${file}`);
        }
      } catch {
        // ignore
      }
      return cached;
    }
  } catch {
    // fallback to localStorage
  }
  return getTinyAsrModelCachedSync(language);
}

let sharedWorker: Worker | null = null;
let nextRequestId = 1;

function getWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker("/tinyasr-models/tinyasr-worker.mjs?v=2", {
      type: "module"
    });
  }
  return sharedWorker;
}

export function resetBrowserTinyAsrWorker(): void {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
}

async function decodeAudioTo16kMono(blob: Blob): Promise<{ pcm: Float32Array; durationMs: number }> {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  const decodeCtx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    void decodeCtx.close().catch(() => {});
  }

  const targetRate = 16000;
  const durationMs = Math.round(decoded.duration * 1000);
  const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));
  const offline = new OfflineAudioContext(1, frameCount, targetRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  return { pcm: rendered.getChannelData(0), durationMs };
}

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const SENTENCE_END_RE = /[.!?。！？…]$/;
const CLAUSE_BREAK_RE = /[,;，；、]$/;
const EN_SPLIT_BEFORE_WORDS = new Set([
  "and",
  "but",
  "or",
  "so",
  "because",
  "when",
  "while",
  "where",
  "that",
  "which",
  "who",
  "although",
  "though",
  "if",
  "unless",
  "until",
  "then",
  "however"
]);

function estimateWordDurationSec(word: TinyAsrWord): number {
  if (typeof word.end === "number" && typeof word.start === "number" && word.end > word.start) {
    return word.end - word.start;
  }
  const clean = (word.text ?? "").trim();
  if (!clean) return 0.2;
  if (CJK_CHAR_RE.test(clean)) {
    return Math.min(0.9, Math.max(0.18, clean.length * 0.22));
  }
  return Math.min(0.85, Math.max(0.16, 0.14 + clean.length * 0.055));
}

function joinWordsText(words: TinyAsrWord[]): string {
  let out = "";
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const t = (w.text ?? "").replace(/\s+/g, " ").trim();
    if (!t || t === "\n" || t === "\n\n") continue;
    if (!out) {
      out = t;
      continue;
    }
    const prevLast = out[out.length - 1];
    const nextFirst = t[0];
    const isPunct = /^[.,!?;:)\]}%，。！？；：、》」』】]/.test(t);
    const bothCjk = CJK_CHAR_RE.test(prevLast) && CJK_CHAR_RE.test(nextFirst);
    if (w.join || isPunct || bothCjk) {
      out += t;
    } else {
      out += ` ${t}`;
    }
  }
  return out.trim();
}

class WordToCueAccumulator {
  private buffer: TinyAsrWord[] = [];
  private allCues: SubtitleCue[] = [];

  pushWords(words: TinyAsrWord[]): SubtitleCue[] {
    const emitted: SubtitleCue[] = [];
    for (const w of words) {
      const text = w.text ?? "";
      if (text === "\n" || text === "\n\n") {
        const cue = this.flushSlice(this.buffer.length);
        if (cue) emitted.push(cue);
        continue;
      }
      if (!text.trim()) continue;

      if (this.buffer.length > 0) {
        const prev = this.buffer[this.buffer.length - 1];
        const prevStart = typeof prev.start === "number" ? prev.start : 0;
        const prevEstEnd =
          typeof prev.end === "number" ? prev.end : prevStart + estimateWordDurationSec(prev);
        const currStart = typeof w.start === "number" ? w.start : prevEstEnd;
        const silenceGap = currStart - prevEstEnd;
        const prevTrimmed = (prev.text ?? "").trim();
        const prevHasClause = CLAUSE_BREAK_RE.test(prevTrimmed);
        const isShortStub = this.buffer.length < 3;

        // Only split mid-sentence on a genuine silence pause (not word duration!)
        const pauseThreshold = isShortStub ? 1.8 : prevHasClause ? 0.85 : 1.25;
        if (silenceGap > pauseThreshold) {
          const cue = this.flushSlice(this.buffer.length);
          if (cue) emitted.push(cue);
        }
      }

      this.buffer.push(w);

      const joined = joinWordsText(this.buffer);
      const isCjk = CJK_CHAR_RE.test(joined);
      const wordCount = this.buffer.length;
      const charCount = joined.length;
      const trimmed = text.trim();

      if (SENTENCE_END_RE.test(trimmed)) {
        const cue = this.flushSlice(this.buffer.length);
        if (cue) emitted.push(cue);
        continue;
      }

      // Soft break at comma/semicolon once the line is reasonably full
      if (CLAUSE_BREAK_RE.test(trimmed) && (isCjk ? charCount >= 20 : wordCount >= 10 || charCount >= 56)) {
        const cue = this.flushSlice(this.buffer.length);
        if (cue) emitted.push(cue);
        continue;
      }

      // When hitting max length without sentence-ending punctuation, backtrack to a
      // natural phrase boundary and keep at least 3 trailing words in the buffer so
      // we never strand a 1-2 word orphan (e.g. "in.") on the next line.
      const hitMaxLen = isCjk ? charCount >= 34 : wordCount >= 18 || charCount >= 96;
      if (hitMaxLen) {
        const splitIdx = this.findNaturalSplitIndex(isCjk);
        const cue = this.flushSlice(splitIdx);
        if (cue) emitted.push(cue);
      }
    }
    return emitted;
  }

  finish(durationMs: number): SubtitleCue[] {
    const emitted: SubtitleCue[] = [];
    const last = this.flushSlice(this.buffer.length, durationMs);
    if (last) emitted.push(last);
    return emitted;
  }

  getAllCues(): SubtitleCue[] {
    return this.allCues;
  }

  private findNaturalSplitIndex(isCjk: boolean): number {
    const len = this.buffer.length;
    const minKeepTail = isCjk ? 4 : 3;
    const minHead = isCjk ? 8 : 5;
    if (len <= minHead + minKeepTail) {
      return Math.max(1, len - minKeepTail);
    }

    // 1. Prefer splitting right after the last comma / clause mark
    for (let i = len - minKeepTail - 1; i >= minHead; i -= 1) {
      if (CLAUSE_BREAK_RE.test((this.buffer[i].text ?? "").trim())) {
        return i + 1;
      }
    }

    // 2. For non-CJK, prefer splitting before a conjunction / clause starter
    if (!isCjk) {
      for (let i = len - minKeepTail; i >= minHead; i -= 1) {
        const lower = (this.buffer[i].text ?? "").trim().toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, "");
        if (EN_SPLIT_BEFORE_WORDS.has(lower)) {
          return i;
        }
      }
    }

    // 3. Fallback: split leaving `minKeepTail` words for the next line
    return len - minKeepTail;
  }

  private flushSlice(count: number, fallbackEndMs?: number): SubtitleCue | null {
    const take = Math.min(count, this.buffer.length);
    if (take <= 0) return null;
    const slice = this.buffer.splice(0, take);
    const text = joinWordsText(slice);
    const first = slice[0];
    const last = slice[slice.length - 1];
    if (!text) return null;

    const startSec = typeof first.start === "number" ? first.start : 0;
    const nextBuffered = this.buffer[0];
    const estEndSec =
      typeof last.end === "number"
        ? last.end
        : typeof last.start === "number"
        ? last.start + estimateWordDurationSec(last)
        : startSec + 1.5;
    const endSec =
      nextBuffered && typeof nextBuffered.start === "number" && nextBuffered.start > startSec
        ? Math.min(nextBuffered.start, estEndSec + 0.35)
        : estEndSec;

    const startMs = Math.max(0, Math.round(startSec * 1000));
    const endMs = Math.max(
      startMs + 400,
      fallbackEndMs && fallbackEndMs > startMs
        ? Math.min(fallbackEndMs, Math.round(endSec * 1000))
        : Math.round(endSec * 1000)
    );

    const cue: SubtitleCue = {
      id: createCueId(),
      startMs,
      endMs,
      text
    };
    this.allCues.push(cue);
    return cue;
  }
}

export async function transcribeWithTinyAsr(params: {
  audioBlob: Blob;
  language: string;
  onProgress?: (event: TinyAsrProgressEvent) => void;
  onSegments?: (newCues: SubtitleCue[], progress: number) => void;
  signal?: AbortSignal;
}): Promise<{ cues: SubtitleCue[]; detectedLanguage?: string }> {
  const { audioBlob, language, onProgress, onSegments, signal } = params;

  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  onProgress?.({ stage: "decoding", percent: 5 });
  const { pcm, durationMs } = await decodeAudioTo16kMono(audioBlob);
  onProgress?.({ stage: "decoding", percent: 100, durationMs });

  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const worker = getWorker();
  const id = nextRequestId++;
  const accumulator = new WordToCueAccumulator();

  return new Promise((resolve, reject) => {
    let detectedLanguage: string | undefined;

    const cleanup = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      worker.removeEventListener("messageerror", onMessageError);
      signal?.removeEventListener("abort", onAbort);
    };

    const onAbort = () => {
      cleanup();
      resetBrowserTinyAsrWorker();
      reject(new DOMException("Aborted", "AbortError"));
    };

    const onError = (err: ErrorEvent) => {
      cleanup();
      resetBrowserTinyAsrWorker();
      const detail =
        err.message || (err.filename ? `${err.filename}:${err.lineno}` : "Failed to initialize TinyASR worker");
      reject(new Error(`TinyASR worker error: ${detail}`));
    };

    const onMessageError = () => {
      cleanup();
      resetBrowserTinyAsrWorker();
      reject(new Error("TinyASR worker message serialization error"));
    };

    const onMessage = (event: MessageEvent<TinyAsrWorkerMessage>) => {
      const msg = event.data;
      if (!msg || msg.id !== id) return;

      if (msg.type === "status") {
        if (msg.status === "loading") {
          onProgress?.({ stage: "loading", percent: 5, durationMs });
        } else if (msg.status === "transcribing") {
          if (msg.modelFile) markTinyAsrModelCached(msg.modelFile);
          if (msg.language) detectedLanguage = msg.language;
          onProgress?.({
            stage: "transcribing",
            percent: 2,
            durationMs,
            detectedLanguage
          });
        }
        return;
      }

      if (msg.type === "progress") {
        onProgress?.({
          stage: msg.stage ?? "loading",
          percent: Math.max(0, Math.min(100, msg.percent ?? 0)),
          durationMs,
          detectedLanguage
        });
        return;
      }

      if (msg.type === "words") {
        const pct = typeof msg.progress === "number" ? Math.round(msg.progress * 100) : 50;
        const newCues = accumulator.pushWords(msg.words ?? []);
        if (newCues.length > 0) {
          onSegments?.(newCues, msg.progress ?? pct / 100);
        }
        onProgress?.({
          stage: "transcribing",
          percent: Math.max(2, Math.min(99, pct)),
          durationMs,
          detectedLanguage
        });
        return;
      }

      if (msg.type === "error") {
        cleanup();
        reject(new Error(msg.error || "TinyASR transcription failed"));
        return;
      }

      if (msg.type === "done") {
        cleanup();
        if (msg.modelFile) markTinyAsrModelCached(msg.modelFile);
        if (msg.language) detectedLanguage = msg.language;
        const tailCues = accumulator.finish(durationMs);
        if (tailCues.length > 0) {
          onSegments?.(tailCues, 1);
        }
        resolve({
          cues: accumulator.getAllCues(),
          detectedLanguage
        });
      }
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.addEventListener("messageerror", onMessageError);

    worker.postMessage(
      {
        id,
        audio: pcm,
        language,
        origin: window.location.origin
      },
      [pcm.buffer]
    );
  });
}
