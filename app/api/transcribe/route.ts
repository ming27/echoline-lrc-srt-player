import { NextRequest, NextResponse } from "next/server";
import { createCueId, parseSrt, type SubtitleCue } from "@/lib/subtitles/parser";

export const runtime = "nodejs";

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB safety cap

function envConfig() {
  return {
    baseUrl: (process.env.AI_TRANSCRIBE_BASE_URL || "").trim(),
    apiKey: (process.env.AI_TRANSCRIBE_API_KEY || "").trim(),
    model: (process.env.AI_TRANSCRIBE_MODEL || "whisper-1").trim(),
    providerType: (process.env.AI_TRANSCRIBE_PROVIDER || "openai").trim()
  };
}

/**
 * Returns non-sensitive server-side preset availability (never exposes API keys).
 */
export async function GET() {
  const cfg = envConfig();
  return NextResponse.json({
    serverConfigured: Boolean(cfg.baseUrl),
    defaultBaseUrl: cfg.baseUrl,
    defaultModel: cfg.model,
    defaultProvider: cfg.providerType
  });
}

function normalizeEndpoint(baseUrl: string, providerType: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (providerType === "whispercpp") {
    if (clean.endsWith("/inference") || clean.endsWith("/audio/transcriptions")) {
      return clean;
    }
    return `${clean}/inference`;
  }
  if (clean.endsWith("/audio/transcriptions")) {
    return clean;
  }
  if (clean.endsWith("/v1")) {
    return `${clean}/audio/transcriptions`;
  }
  return `${clean}/v1/audio/transcriptions`;
}

function parseVttToCues(vtt: string): SubtitleCue[] {
  // Convert VTT decimal dots to SRT commas and reuse parseSrt.
  const cleaned = vtt
    .replace(/^\uFEFF/, "")
    .replace(/^WEBVTT[^\n]*\n+/i, "")
    .replace(/(\d{2}:\d{2}:\d{2})\.(\d{3})/g, "$1,$2")
    .replace(/(\b\d{2}:\d{2})\.(\d{3})/g, "00:$1,$2");
  return parseSrt(cleaned);
}

interface VerboseSegment {
  start?: number;
  end?: number;
  text?: string;
}

function cuesFromVerboseJson(payload: {
  text?: string;
  segments?: VerboseSegment[];
  transcription?: Array<{
    offsets?: { from?: number; to?: number };
    text?: string;
  }>;
}): SubtitleCue[] {
  if (Array.isArray(payload.segments) && payload.segments.length > 0) {
    const cues: SubtitleCue[] = [];
    for (const seg of payload.segments) {
      const text = (seg.text ?? "").trim();
      if (!text) continue;
      const startMs = Math.max(0, Math.round((seg.start ?? 0) * 1000));
      const endMs = Math.max(startMs + 500, Math.round((seg.end ?? (seg.start ?? 0) + 2.5) * 1000));
      cues.push({ id: createCueId(), startMs, endMs, text });
    }
    if (cues.length > 0) return cues;
  }

  // whisper.cpp json format: { transcription: [{ offsets: { from, to }, text }] }
  if (Array.isArray(payload.transcription) && payload.transcription.length > 0) {
    const cues: SubtitleCue[] = [];
    for (const item of payload.transcription) {
      const text = (item.text ?? "").trim();
      if (!text) continue;
      const startMs = Math.max(0, Math.round(item.offsets?.from ?? 0));
      const endMs = Math.max(startMs + 500, Math.round(item.offsets?.to ?? startMs + 2500));
      cues.push({ id: createCueId(), startMs, endMs, text });
    }
    if (cues.length > 0) return cues;
  }

  const fallbackText = (payload.text ?? "").trim();
  if (fallbackText) {
    return [{ id: createCueId(), startMs: 0, endMs: 5000, text: fallbackText }];
  }
  return [];
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof Blob)) {
      return NextResponse.json({ error: "Missing audio file." }, { status: 400 });
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "Audio file exceeds the 100 MB API upload limit." },
        { status: 413 }
      );
    }

    const defaults = envConfig();
    const providerType = String(form.get("providerType") || defaults.providerType || "openai").trim();
    const rawBaseUrl = String(form.get("baseUrl") || defaults.baseUrl || "").trim();
    const apiKey = String(form.get("apiKey") || defaults.apiKey || "").trim();
    const model = String(form.get("model") || defaults.model || "whisper-1").trim();
    const language = String(form.get("language") || "auto").trim();
    const fileName =
      String(form.get("fileName") || (file instanceof File ? file.name : "audio.mp3")).trim() ||
      "audio.mp3";

    if (!rawBaseUrl) {
      return NextResponse.json(
        {
          error:
            "Missing AI API Base URL. Configure it in the dialog or set AI_TRANSCRIBE_BASE_URL in .env.local."
        },
        { status: 400 }
      );
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawBaseUrl);
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        throw new Error("Unsupported protocol");
      }
    } catch {
      return NextResponse.json({ error: "Invalid Base URL (must start with http:// or https://)." }, { status: 400 });
    }

    const endpoint = normalizeEndpoint(parsedUrl.toString(), providerType);
    const upstreamForm = new FormData();
    upstreamForm.append("file", file, fileName);

    if (providerType === "whispercpp") {
      upstreamForm.append("response_format", "srt");
      if (language && language !== "auto") {
        upstreamForm.append("language", language);
      }
    } else {
      if (model) upstreamForm.append("model", model);
      upstreamForm.append("response_format", "verbose_json");
      if (language && language !== "auto") {
        upstreamForm.append("language", language);
      }
    }

    const headers: Record<string, string> = {};
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5 * 60 * 1000);
    let upstreamRes: Response;
    try {
      upstreamRes = await fetch(endpoint, {
        method: "POST",
        headers,
        body: upstreamForm,
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }

    // Some OpenAI-compatible servers don't support `verbose_json`; retry with `srt`.
    if (!upstreamRes.ok && providerType !== "whispercpp" && upstreamRes.status === 400) {
      const retryForm = new FormData();
      retryForm.append("file", file, fileName);
      if (model) retryForm.append("model", model);
      retryForm.append("response_format", "srt");
      if (language && language !== "auto") {
        retryForm.append("language", language);
      }
      const retryRes = await fetch(endpoint, {
        method: "POST",
        headers,
        body: retryForm
      });
      if (retryRes.ok) {
        upstreamRes = retryRes;
      }
    }

    const rawBody = await upstreamRes.text();
    if (!upstreamRes.ok) {
      let errMsg = `Upstream API returned HTTP ${upstreamRes.status}`;
      try {
        const parsedErr = JSON.parse(rawBody) as { error?: { message?: string } | string; message?: string };
        if (typeof parsedErr.error === "string") errMsg = parsedErr.error;
        else if (parsedErr.error?.message) errMsg = parsedErr.error.message;
        else if (parsedErr.message) errMsg = parsedErr.message;
      } catch {
        if (rawBody.trim()) errMsg = rawBody.trim().slice(0, 260);
      }
      return NextResponse.json({ error: errMsg }, { status: upstreamRes.status });
    }

    let cues: SubtitleCue[] = [];
    const contentType = upstreamRes.headers.get("content-type") || "";
    const trimmed = rawBody.trim();

    if (contentType.includes("json") || trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        cues = cuesFromVerboseJson(parsed);
      } catch {
        cues = parseSrt(trimmed);
      }
    } else if (trimmed.startsWith("WEBVTT")) {
      cues = parseVttToCues(trimmed);
    } else {
      cues = parseSrt(trimmed);
      if (cues.length === 0 && trimmed.length > 0) {
        cues = [{ id: createCueId(), startMs: 0, endMs: 5000, text: trimmed }];
      }
    }

    if (cues.length === 0) {
      return NextResponse.json(
        { error: "Transcription returned no recognizable speech segments." },
        { status: 422 }
      );
    }

    return NextResponse.json({ cues, format: "srt" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Transcription request failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
