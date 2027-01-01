// Self-hosted TinyASR WebAssembly worker for EchoLine Web.
// Runs 100% locally in the browser with CacheStorage caching and real-time word streaming.

const CACHE_NAME = "echoline-tinyasr-cache-v1";
const BEAM = 1;
const CN_CDN_BASE = "https://cdn.ming27.com/tinyasr-models";
const CF_R2_BASE = "https://echoline-cdn.lvmingtao.workers.dev/models/tinyasr";

const CN_TIMEZONES = new Set([
  "Asia/Shanghai",
  "Asia/Chongqing",
  "Asia/Harbin",
  "Asia/Urumqi",
  "Asia/Kashgar"
]);

function isLikelyChinaMainland() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    if (CN_TIMEZONES.has(tz)) return true;
  } catch {
    // ignore
  }
  try {
    const lang = (self.navigator && self.navigator.language) || "";
    if (/^zh(-cn|-hans)?$/i.test(lang)) return true;
  } catch {
    // ignore
  }
  return false;
}

function getModelBaseCandidates(origin) {
  const sameOrigin = `${origin}/tinyasr-models`;
  const ordered = isLikelyChinaMainland()
    ? [CN_CDN_BASE, CF_R2_BASE, sameOrigin]
    : [CF_R2_BASE, CN_CDN_BASE, sameOrigin];
  return Array.from(new Set(ordered));
}

const MODEL_MAP = {
  en: { file: "en-ru-uk.tzf.gz", code: "en", mb: 32 },
  zh: { file: "zh.tzf.gz", code: "zh-Hans", mb: 36 },
  ja: { file: "ja.tzf.gz", code: "ja", mb: 37 },
  ko: { file: "ko.tzf.gz", code: "ko", mb: 36 },
  es: { file: "en-es-it-pt.tzf.gz", code: "es", mb: 31 },
  fr: { file: "fr-de.tzf.gz", code: "fr", mb: 31 },
  de: { file: "fr-de.tzf.gz", code: "de", mb: 31 },
  ru: { file: "en-ru-uk.tzf.gz", code: "ru", mb: 32 },
  uk: { file: "en-ru-uk.tzf.gz", code: "uk", mb: 32 },
  it: { file: "en-es-it-pt.tzf.gz", code: "it", mb: 31 },
  pt: { file: "en-es-it-pt.tzf.gz", code: "pt", mb: 31 }
};

let wasmExports = null;
let wasmMemory = null;
let vadBytes = null;
let lidHandle = 0;
let lidLangs = [];
const loadedModels = new Map(); // file -> model pointer

function mem() {
  return new Uint8Array(wasmMemory.buffer);
}

function readCString(ptr) {
  if (!ptr) return "";
  const buf = mem();
  let end = ptr;
  while (buf[end] !== 0) end += 1;
  return new TextDecoder().decode(buf.subarray(ptr, end));
}

function putBytes(u8) {
  const ptr = wasmExports.tinyasr_alloc(u8.length);
  mem().set(u8, ptr);
  return [ptr, u8.length];
}

function putCString(text) {
  return putBytes(new TextEncoder().encode(`${text}\0`));
}

function freeBytes([ptr, len]) {
  wasmExports.tinyasr_dealloc(ptr, len);
}

function withPcm(samples, fn) {
  const byteLen = samples.length * 4;
  const ptr = wasmExports.tinyasr_alloc(byteLen);
  new Float32Array(wasmMemory.buffer, ptr, samples.length).set(samples);
  try {
    return fn(ptr);
  } finally {
    wasmExports.tinyasr_dealloc(ptr, byteLen);
  }
}

async function gunzip(arrayBuffer) {
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  writer.write(new Uint8Array(arrayBuffer));
  writer.close();
  return new Response(ds.readable).arrayBuffer();
}

async function fetchCachedBytes(origin, fileName, onProgress) {
  const cacheKey = `${origin}/tinyasr-models/${fileName}`;
  let cache = null;
  try {
    if ("caches" in self) {
      cache = await self.caches.open(CACHE_NAME);
      const cached = await cache.match(cacheKey);
      if (cached && cached.ok) {
        onProgress?.(100);
        return await cached.arrayBuffer();
      }
    }
  } catch {
    cache = null;
  }

  const bases = getModelBaseCandidates(origin);
  let lastError = null;

  for (const base of bases) {
    const url = `${base}/${fileName}`;
    try {
      const resp = await fetch(url, { mode: "cors" });
      if (!resp.ok) {
        lastError = new Error(`HTTP ${resp.status} for ${url}`);
        continue;
      }

      const total = Number(resp.headers.get("content-length") || "0");
      let buf;
      if (!resp.body || !total) {
        buf = await resp.arrayBuffer();
      } else {
        const reader = resp.body.getReader();
        const chunks = [];
        let loaded = 0;
        let lastPct = -1;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          loaded += value.length;
          const pct = Math.min(99, Math.round((loaded / total) * 100));
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress?.(pct);
          }
        }

        const combined = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.length;
        }
        buf = combined.buffer;
      }

      if (cache) {
        try {
          await cache.put(
            cacheKey,
            new Response(buf.slice(0), {
              headers: { "Content-Type": "application/octet-stream" }
            })
          );
        } catch {
          // ignore quota errors
        }
      }
      onProgress?.(100);
      return buf;
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to fetch TinyASR asset ${fileName}`);
}

async function ensureRuntime(origin, id) {
  if (wasmExports && vadBytes) return;
  const [wasmBuf, vadGz] = await Promise.all([
    fetchCachedBytes(origin, "tinyasr.wasm", (pct) => {
      self.postMessage({ type: "progress", id, stage: "loading", percent: Math.round(pct * 0.1) });
    }),
    fetchCachedBytes(origin, "silero_vad.onnx.gz", (pct) => {
      self.postMessage({ type: "progress", id, stage: "loading", percent: Math.round(5 + pct * 0.1) });
    })
  ]);

  const mod = new WebAssembly.Module(wasmBuf);
  const inst = new WebAssembly.Instance(mod, {
    env: { now: () => performance.now() / 1000 }
  });
  wasmExports = inst.exports;
  wasmMemory = wasmExports.memory;
  vadBytes = new Uint8Array(await gunzip(vadGz));
}

async function ensureLid(origin) {
  if (lidHandle) return;
  const lidGz = await fetchCachedBytes(origin, "tinylid.bin.gz");
  const lidRaw = new Uint8Array(await gunzip(lidGz));
  const ptr = wasmExports.tinylid_alloc(lidRaw.length);
  mem().set(lidRaw, ptr);
  lidHandle = wasmExports.tinylid_load(ptr, lidRaw.length);
  wasmExports.tinylid_dealloc(ptr, lidRaw.length);
  if (!lidHandle) {
    throw new Error("Failed to load TinyLID language detector");
  }
  const n = wasmExports.tinylid_num_languages(lidHandle);
  lidLangs = [];
  for (let i = 0; i < n; i += 1) {
    lidLangs.push(readCString(wasmExports.tinylid_language(lidHandle, i)));
  }
}

function detectLanguage(pcm) {
  if (!lidHandle || lidLangs.length === 0) return "en";
  // Use up to first 25 seconds of audio for fast accurate language ID
  const maxSamples = Math.min(pcm.length, 16000 * 25);
  const slice = pcm.subarray(0, maxSamples);
  const inPtr = wasmExports.tinylid_alloc(slice.length * 4);
  const outPtr = wasmExports.tinylid_alloc(lidLangs.length * 4);
  new Float32Array(wasmMemory.buffer, inPtr, slice.length).set(slice);
  const rc = wasmExports.tinylid_predict(lidHandle, inPtr, slice.length, 16000, 0, outPtr);
  const probs = new Float32Array(wasmMemory.buffer, outPtr, lidLangs.length).slice();
  wasmExports.tinylid_dealloc(inPtr, slice.length * 4);
  wasmExports.tinylid_dealloc(outPtr, lidLangs.length * 4);
  if (rc !== 0) return "en";

  let bestLang = "en";
  let bestProb = -1;
  for (let i = 0; i < lidLangs.length; i += 1) {
    const code = lidLangs[i];
    const baseCode = code.split("-")[0];
    if (baseCode in MODEL_MAP && probs[i] > bestProb) {
      bestProb = probs[i];
      bestLang = baseCode;
    }
  }
  return bestLang;
}

async function ensureModel(origin, file, id) {
  if (loadedModels.has(file)) {
    return loadedModels.get(file);
  }
  const gzBuf = await fetchCachedBytes(origin, file, (pct) => {
    const mapped = Math.min(99, Math.round(15 + pct * 0.8));
    self.postMessage({ type: "progress", id, stage: "loading", percent: mapped });
  });
  const raw = new Uint8Array(await gunzip(gzBuf));
  const a = putBytes(raw);
  const v = putBytes(vadBytes);
  const errPtr = wasmExports.tinyasr_alloc(256);
  mem()[errPtr] = 0;
  const handle = wasmExports.tinyasr_load(a[0], a[1], v[0], v[1], errPtr, 256);
  freeBytes(a);
  freeBytes(v);
  const errMsg = readCString(errPtr);
  wasmExports.tinyasr_dealloc(errPtr, 256);
  if (!handle) {
    throw new Error(errMsg || `Failed to load TinyASR model ${file}`);
  }
  loadedModels.set(file, handle);
  return handle;
}

self.addEventListener("message", async (event) => {
  const msg = event.data;
  if (!msg || typeof msg.id !== "number") return;
  const { id, audio, language, origin } = msg;

  try {
    self.postMessage({ type: "status", id, status: "loading" });
    await ensureRuntime(origin, id);

    let resolvedLang = language && language !== "auto" ? language : "auto";
    if (resolvedLang === "auto") {
      try {
        await ensureLid(origin);
        resolvedLang = detectLanguage(audio);
      } catch {
        resolvedLang = "en";
      }
    }

    const spec = MODEL_MAP[resolvedLang] || MODEL_MAP.en;
    const modelHandle = await ensureModel(origin, spec.file, id);

    self.postMessage({
      type: "status",
      id,
      status: "transcribing",
      language: resolvedLang,
      modelFile: spec.file
    });

    const langBuf = putCString(spec.code);
    const errPtr = wasmExports.tinyasr_alloc(512);
    mem()[errPtr] = 0;
    const fileHandle = wasmExports.tinyasr_file_new(modelHandle, langBuf[0], BEAM, errPtr, 512);
    freeBytes(langBuf);
    const errMsg = readCString(errPtr);
    wasmExports.tinyasr_dealloc(errPtr, 512);
    if (!fileHandle) {
      throw new Error(errMsg || "Could not start TinyASR transcription");
    }

    const totalSec = audio.length / 16000;
    const drain = () => {
      let ptr;
      while ((ptr = wasmExports.tinyasr_file_next(fileHandle))) {
        const jsonStr = readCString(ptr);
        if (!jsonStr) continue;
        let words = [];
        try {
          words = JSON.parse(jsonStr);
        } catch {
          words = [];
        }
        const posSec = wasmExports.tinyasr_file_position(fileHandle);
        const progress = totalSec > 0 ? Math.min(0.99, Math.max(0, posSec / totalSec)) : 0.99;
        if (Array.isArray(words) && words.length > 0) {
          self.postMessage({
            type: "words",
            id,
            words,
            progress
          });
        }
      }
    };

    try {
      const chunkSize = 80000; // 5 seconds at 16 kHz
      for (let off = 0; off < audio.length; off += chunkSize) {
        const chunk = audio.subarray(off, Math.min(off + chunkSize, audio.length));
        withPcm(chunk, (ptr) => wasmExports.tinyasr_file_push(fileHandle, ptr, chunk.length));
        drain();
        const posSec = wasmExports.tinyasr_file_position(fileHandle);
        const progress = totalSec > 0 ? Math.min(0.98, Math.max(0.02, posSec / totalSec)) : 0.5;
        self.postMessage({
          type: "progress",
          id,
          stage: "transcribing",
          percent: Math.round(progress * 100)
        });
      }

      wasmExports.tinyasr_file_finish(fileHandle);
      drain();
    } finally {
      wasmExports.tinyasr_file_free(fileHandle);
    }

    self.postMessage({
      type: "done",
      id,
      language: resolvedLang,
      modelFile: spec.file
    });
  } catch (err) {
    self.postMessage({
      type: "error",
      id,
      error: err instanceof Error ? err.message : String(err)
    });
  }
});
