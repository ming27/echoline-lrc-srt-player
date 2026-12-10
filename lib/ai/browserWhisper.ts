import { createCueId, type SubtitleCue } from "@/lib/subtitles/parser";

interface WhisperWorkerProgress {
  type: "status" | "progress" | "result" | "error";
  id: number;
  status?: string;
  file?: string;
  progress?: number;
  device?: "webgpu" | "wasm";
  chunks?: Array<{ text: string; timestamp: [number | null, number | null] }>;
  text?: string;
  error?: string;
}

export interface BrowserWhisperModelOption {
  id: string;
  labelZh: string;
  labelEn: string;
  sizeLabel: string;
  etaZh: string;
  etaEn: string;
  descZh: string;
  descEn: string;
}

export const BROWSER_WHISPER_MODELS: BrowserWhisperModelOption[] = [
  {
    id: "onnx-community/whisper-tiny",
    labelZh: "Whisper Tiny（多语言 · 轻量极速）",
    labelEn: "Whisper Tiny (Multilingual · Fastest)",
    sizeLabel: "~65 MB",
    etaZh: "约 5–15 秒",
    etaEn: "~5–15s",
    descZh: "下载最快、内存占用最低，适合短音频快速试听与生成初稿。",
    descEn: "Smallest download and lowest memory usage, ideal for quick drafts."
  },
  {
    id: "onnx-community/whisper-base",
    labelZh: "Whisper Base（多语言 · 均衡推荐）",
    labelEn: "Whisper Base (Multilingual · Balanced)",
    sizeLabel: "~100 MB",
    etaZh: "约 10–30 秒",
    etaEn: "~10–30s",
    descZh: "识别准确率明显高于 Tiny，兼顾速度与浏览器内存占用。",
    descEn: "Noticeably more accurate than Tiny while remaining browser-friendly."
  }
];

export const HF_HOSTS = {
  global: "https://huggingface.co/",
  chinaMirror: "https://hf-mirror.com/"
} as const;

const CACHED_MODEL_STORAGE_PREFIX = "echoline_whisper_cached_v1:";

export interface WhisperProgressEvent {
  stage: "decoding" | "loading" | "transcribing";
  percent: number;
  device?: "webgpu" | "wasm";
  durationMs?: number;
}

export function getWhisperModelCachedSync(modelId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(`${CACHED_MODEL_STORAGE_PREFIX}${modelId}`) === "1";
  } catch {
    return false;
  }
}

export function markWhisperModelCached(modelId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${CACHED_MODEL_STORAGE_PREFIX}${modelId}`, "1");
  } catch {
    // ignore storage quota issues
  }
}

export async function isWhisperModelCached(modelId: string): Promise<boolean> {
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
        // ignore
      }
      return cached;
    }
  } catch {
    // Fallback to localStorage
  }
  return getWhisperModelCachedSync(modelId);
}

let sharedWorker: Worker | null = null;
let nextRequestId = 1;

function getWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker("/whisper-worker.mjs", {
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

/**
 * Decodes any browser-supported audio Blob (MP3/M4A/WAV/OGG/FLAC) into a
 * 16 kHz mono Float32Array PCM buffer ready for Whisper inference.
 */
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

export async function transcribeWithBrowserWhisper(params: {
  audioBlob: Blob;
  modelId: string;
  language: string;
  remoteHost: string;
  onProgress?: (event: WhisperProgressEvent) => void;
  signal?: AbortSignal;
}): Promise<{ cues: SubtitleCue[]; device: "webgpu" | "wasm" }> {
  const { audioBlob, modelId, language, remoteHost, onProgress, signal } = params;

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

    const onMessage = (event: MessageEvent<WhisperWorkerProgress>) => {
      const msg = event.data;
      if (!msg || msg.id !== id) return;

      if (msg.type === "status") {
        if (msg.status === "loading") {
          onProgress?.({ stage: "loading", percent: downloadPct, device: msg.device });
        } else if (msg.status === "transcribing") {
          markWhisperModelCached(modelId);
          onProgress?.({ stage: "transcribing", percent: 100, device: msg.device });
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
            device: msg.device
          });
        } else if (!sawTotalProgress && msg.status === "progress" && typeof msg.progress === "number") {
          const isLargeFile = Boolean(msg.file && msg.file.endsWith(".onnx"));
          if (isLargeFile) {
            const approx = Math.min(99, Math.round(msg.progress * 0.9));
            downloadPct = Math.max(downloadPct, approx);
            onProgress?.({
              stage: "loading",
              percent: downloadPct,
              device: msg.device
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
        resolve({ cues, device: msg.device ?? "wasm" });
      }
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);

    worker.postMessage(
      {
        id,
        audio: pcm,
        modelId,
        language,
        remoteHost,
        origin: window.location.origin
      },
      [pcm.buffer]
    );
  });
}
