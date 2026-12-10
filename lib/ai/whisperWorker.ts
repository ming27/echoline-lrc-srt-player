/// <reference lib="webworker" />

import { env, pipeline } from "@huggingface/transformers";

// Force browser cache and disable local filesystem lookup inside Web Worker.
env.allowLocalModels = false;
env.useBrowserCache = true;

export interface WhisperWorkerRequest {
  id: number;
  audio: Float32Array;
  modelId: string;
  language: string;
  remoteHost: string;
}

export interface WhisperWorkerProgress {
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AsrPipeline = any;

let cachedPipeline: AsrPipeline | null = null;
let cachedKey = "";
let cachedDevice: "webgpu" | "wasm" = "wasm";

async function hasWebGpu(): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown | null> };
    };
    if (!nav?.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function getTranscriber(
  modelId: string,
  remoteHost: string,
  requestId: number
): Promise<{ transcriber: AsrPipeline; device: "webgpu" | "wasm" }> {
  const key = `${remoteHost}|${modelId}`;
  if (cachedPipeline && cachedKey === key) {
    return { transcriber: cachedPipeline, device: cachedDevice };
  }

  env.remoteHost = remoteHost.endsWith("/") ? remoteHost : `${remoteHost}/`;
  const useGpu = await hasWebGpu();
  const device: "webgpu" | "wasm" = useGpu ? "webgpu" : "wasm";

  const postProgress = (info: {
    status?: string;
    file?: string;
    progress?: number;
  }) => {
    const msg: WhisperWorkerProgress = {
      type: "progress",
      id: requestId,
      status: info.status,
      file: info.file,
      progress: typeof info.progress === "number" ? info.progress : undefined,
      device
    };
    self.postMessage(msg);
  };

  try {
    cachedPipeline = await pipeline("automatic-speech-recognition", modelId, {
      device,
      dtype:
        device === "webgpu"
          ? { encoder_model: "fp32", decoder_model_merged: "q4" }
          : "q8",
      progress_callback: postProgress
    });
    cachedKey = key;
    cachedDevice = device;
    return { transcriber: cachedPipeline, device };
  } catch (gpuErr) {
    if (device === "webgpu") {
      // Fallback gracefully to WASM if WebGPU adapter fails at runtime.
      cachedPipeline = await pipeline("automatic-speech-recognition", modelId, {
        device: "wasm",
        dtype: "q8",
        progress_callback: postProgress
      });
      cachedKey = key;
      cachedDevice = "wasm";
      return { transcriber: cachedPipeline, device: "wasm" };
    }
    throw gpuErr;
  }
}

self.addEventListener("message", async (event: MessageEvent<WhisperWorkerRequest>) => {
  const { id, audio, modelId, language, remoteHost } = event.data;
  try {
    self.postMessage({
      type: "status",
      id,
      status: "loading"
    } satisfies WhisperWorkerProgress);

    const { transcriber, device } = await getTranscriber(modelId, remoteHost, id);

    self.postMessage({
      type: "status",
      id,
      status: "transcribing",
      device
    } satisfies WhisperWorkerProgress);

    const isEnglishOnly = modelId.endsWith(".en");
    const options: Record<string, unknown> = {
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5
    };
    if (!isEnglishOnly) {
      options.task = "transcribe";
      if (language && language !== "auto") {
        options.language = language;
      }
    }

    const output = (await transcriber(audio, options)) as {
      text?: string;
      chunks?: Array<{ text?: string; timestamp?: [number | null, number | null] }>;
    };

    const chunks = (output.chunks ?? [])
      .map((c) => ({
        text: (c.text ?? "").trim(),
        timestamp: (c.timestamp ?? [0, null]) as [number | null, number | null]
      }))
      .filter((c) => c.text.length > 0);

    self.postMessage({
      type: "result",
      id,
      device,
      text: (output.text ?? "").trim(),
      chunks
    } satisfies WhisperWorkerProgress);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({
      type: "error",
      id,
      error: message
    } satisfies WhisperWorkerProgress);
  }
});
