import { env, pipeline } from "/whisper/ort/transformers.web.min.js";

env.allowLocalModels = false;
env.useBrowserCache = true;

let cachedPipeline = null;
let cachedKey = "";
let cachedDevice = "wasm";

async function hasWebGpu() {
  try {
    if (!self.navigator || !self.navigator.gpu) return false;
    const adapter = await self.navigator.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function getTranscriber(modelId, remoteHost, origin, requestId) {
  const key = `${remoteHost}|${modelId}`;
  if (cachedPipeline && cachedKey === key) {
    return { transcriber: cachedPipeline, device: cachedDevice };
  }

  const cleanOrigin = origin.replace(/\/+$/, "");
  env.remoteHost = remoteHost.endsWith("/") ? remoteHost : `${remoteHost}/`;
  if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
    env.backends.onnx.wasm.wasmPaths = `${cleanOrigin}/whisper/ort/`;
  }

  const useGpu = await hasWebGpu();
  const device = useGpu ? "webgpu" : "wasm";

  const postProgress = (info) => {
    self.postMessage({
      type: "progress",
      id: requestId,
      status: info?.status,
      file: info?.file,
      progress: typeof info?.progress === "number" ? info.progress : undefined,
      device
    });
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

self.addEventListener("message", async (event) => {
  const { id, audio, modelId, language, remoteHost, origin } = event.data || {};
  try {
    self.postMessage({
      type: "status",
      id,
      status: "loading"
    });

    const { transcriber, device } = await getTranscriber(modelId, remoteHost, origin, id);

    self.postMessage({
      type: "status",
      id,
      status: "transcribing",
      device
    });

    const isEnglishOnly = String(modelId || "").endsWith(".en");
    const options = {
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

    const output = await transcriber(audio, options);

    const chunks = (output?.chunks || [])
      .map((c) => ({
        text: String(c?.text || "").trim(),
        timestamp: c?.timestamp || [0, null]
      }))
      .filter((c) => c.text.length > 0);

    self.postMessage({
      type: "result",
      id,
      device,
      text: String(output?.text || "").trim(),
      chunks
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({
      type: "error",
      id,
      error: message
    });
  }
});
