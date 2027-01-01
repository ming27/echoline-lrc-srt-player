import { createCueId, type SubtitleCue } from "@/lib/subtitles/parser";

export const WHISPER_BASE_MODEL_ID = "onnx-community/whisper-base";
const CACHED_MODEL_STORAGE_PREFIX = "echoline_whisper_cached_v1:";

export interface WhisperProgressEvent {
  stage: "decoding" | "loading" | "transcribing";
  percent: number;
  threaded?: boolean;
  durationMs?: number;
}

export function getWhisperModelCachedSync(modelId: string = WHISPER_BASE_MODEL_ID): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(`${CACHED_MODEL_STORAGE_PREFIX}${modelId}`) === "1";
  } catch {
    return false;
  }
}

export function markWhisperModelCached(modelId: string = WHISPER_BASE_MODEL_ID): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${CACHED_MODEL_STORAGE_PREFIX}${modelId}`, "1");
  } catch {
    // ignore storage quota issues
  }
}

export async function isWhisperModelCached(modelId: string = WHISPER_BASE_MODEL_ID): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    if ("caches" in window) {
      const cache = await window.caches.open("transformers-cache");
      const keys = await cache.keys();
      const urls = keys.map((req) => req.url);
      const hasEncoder = urls.some((u) => u.includes(modelId) && u.includes("encoder_model"));
      const hasDecoder = urls.some((u) => u.includes(modelId) && u.includes("decoder_model"));
      const cached = hasEncoder && hasDecoder;
      try {
        if (cached) {
          window.localStorage.setItem(`${CACHED_MODEL_STORAGE_PREFIX}${modelId}`, "1");
        } else {
          window.localStorage.removeItem(`${CACHED_MODEL_STORAGE_PREFIX}${modelId}`);
        }
      } catch {
        // ignore storage quota issues
      }
      return cached;
    }
  } catch {
    // Fallback to localStorage if Cache Storage is unavailable
  }
  return getWhisperModelCachedSync(modelId);
}

interface WhisperWorkerProgress {
  type: "status" | "progress" | "result" | "error";
  id: number;
  status?: string;
  file?: string;
  progress?: number;
  threaded?: boolean;
  chunks?: Array<{ text: string; timestamp: [number | null, number | null] }>;
  text?: string;
  error?: string;
}

let sharedWorker: Worker | null = null;
let nextRequestId = 1;

function getWorker(): Worker {
  if (!sharedWorker) {
    // Load the self-hosted ES module worker directly (bypasses Next.js Turbopack
    // classic importScripts worker wrapper which breaks `{ type: "module" }`).
    sharedWorker = new Worker("/whisper-models/whisper-worker.mjs?v=4", {
      type: "module"
    });
  }
  return sharedWorker;
}

export function resetBrowserWhisperWorker(): void {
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

export async function transcribeWithWhisperBase(params: {
  audioBlob: Blob;
  language: string;
  onProgress?: (event: WhisperProgressEvent) => void;
  onSegments?: (newCues: SubtitleCue[], progress: number) => void;
  signal?: AbortSignal;
}): Promise<{ cues: SubtitleCue[]; threaded: boolean }> {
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

  return new Promise((resolve, reject) => {
    let downloadPct = 0;
    let sawTotalProgress = false;

    const cleanup = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      worker.removeEventListener("messageerror", onMessageError);
      signal?.removeEventListener("abort", onAbort);
    };

    const onAbort = () => {
      cleanup();
      resetBrowserWhisperWorker();
      reject(new DOMException("Aborted", "AbortError"));
    };

    const onError = (err: ErrorEvent) => {
      cleanup();
      resetBrowserWhisperWorker();
      const detail = err.message || (err.filename ? `${err.filename}:${err.lineno}` : "Failed to initialize Whisper worker");
      reject(new Error(`Whisper worker error: ${detail}`));
    };

    const onMessageError = () => {
      cleanup();
      resetBrowserWhisperWorker();
      reject(new Error("Whisper worker message serialization error"));
    };

    const onMessage = (event: MessageEvent<WhisperWorkerProgress>) => {
      const msg = event.data;
      if (!msg || msg.id !== id) return;

      if (msg.type === "status") {
        if (msg.status === "loading") {
          onProgress?.({ stage: "loading", percent: downloadPct, threaded: msg.threaded });
        } else if (msg.status === "transcribing") {
          markWhisperModelCached(WHISPER_BASE_MODEL_ID);
          onProgress?.({ stage: "transcribing", percent: 100, threaded: msg.threaded });
        }
        return;
      }

      if (msg.type === "progress") {
        if (msg.status === "progress_total" && typeof msg.progress === "number") {
          sawTotalProgress = true;
          downloadPct = Math.max(downloadPct, Math.min(100, Math.round(msg.progress)));
          onProgress?.({
            stage: "loading",
            percent: downloadPct,
            threaded: msg.threaded
          });
        } else if (!sawTotalProgress && msg.status === "progress" && typeof msg.progress === "number") {
          const isLargeFile = Boolean(msg.file && msg.file.endsWith(".onnx"));
          if (isLargeFile) {
            const approx = Math.min(99, Math.round(msg.progress * 0.9));
            downloadPct = Math.max(downloadPct, approx);
            onProgress?.({
              stage: "loading",
              percent: downloadPct,
              threaded: msg.threaded
            });
          }
        }
        return;
      }

      if (msg.type === "error") {
        cleanup();
        reject(new Error(msg.error || "Transcription failed"));
        return;
      }

      if (msg.type === "result") {
        cleanup();
        const rawChunks = msg.chunks ?? [];
        const cues: SubtitleCue[] = [];
        for (let i = 0; i < rawChunks.length; i += 1) {
          const item = rawChunks[i];
          const text = item.text.trim();
          if (!text) continue;
          const startSec = typeof item.timestamp[0] === "number" ? item.timestamp[0] : 0;
          const nextStartSec =
            i + 1 < rawChunks.length && typeof rawChunks[i + 1].timestamp[0] === "number"
              ? (rawChunks[i + 1].timestamp[0] as number)
              : null;
          const endSec =
            typeof item.timestamp[1] === "number"
              ? item.timestamp[1]
              : nextStartSec ?? Math.max(startSec + 2.5, durationMs / 1000);
          const startMs = Math.max(0, Math.round(startSec * 1000));
          const endMs = Math.max(startMs + 500, Math.round(endSec * 1000));
          cues.push({
            id: createCueId(),
            startMs,
            endMs,
            text
          });
        }
        if (cues.length === 0 && msg.text) {
          cues.push({
            id: createCueId(),
            startMs: 0,
            endMs: Math.max(3000, durationMs),
            text: msg.text
          });
        }
        if (cues.length > 0) {
          onSegments?.(cues, 1);
        }
        resolve({ cues, threaded: Boolean(msg.threaded) });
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
