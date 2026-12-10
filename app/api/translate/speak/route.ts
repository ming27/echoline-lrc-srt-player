import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { cleanSelectedText, detectSourceLang, type SourceLang } from "@/lib/translate/lang";

export const runtime = "nodejs";

const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQ = 90;
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

const SPEAK_CACHE_DIR =
  process.env.SPEAK_CACHE_DIR ||
  path.join(os.tmpdir(), "echoline-web-speak-cache");

function getClientIp(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  return "unknown";
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = rateLimitBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    rateLimitBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (bucket.count >= RATE_LIMIT_MAX_REQ) return false;
  bucket.count += 1;
  return true;
}

async function fetchAudioBuffer(url: string, timeoutMs = 4500): Promise<Buffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
      }
    });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!ct.includes("audio") && !ct.includes("mpeg") && !ct.includes("octet-stream")) {
      return null;
    }
    const ab = await res.arrayBuffer();
    if (ab.byteLength < 256) return null;
    return Buffer.from(ab);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPronunciationMp3(text: string, lang: SourceLang): Promise<Buffer | null> {
  // 1. Primary: Youdao dictionary studio pronunciation (128-160kbps MP3)
  const youdaoUrl =
    lang === "ja"
      ? `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text)}&le=jap`
      : lang === "zh"
      ? `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text)}&le=zh`
      : `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text)}&type=2`;

  const primary = await fetchAudioBuffer(youdaoUrl);
  if (primary) return primary;

  // 2. Fallback: Baidu TTS (handles multi-word Chinese/Japanese/English phrases)
  const baiduLan = lang === "ja" ? "jp" : lang === "zh" ? "zh" : "en";
  const baiduSpd = lang === "zh" ? "5" : "3";
  const baiduUrl = `https://fanyi.baidu.com/gettts?lan=${baiduLan}&text=${encodeURIComponent(text)}&spd=${baiduSpd}&source=web`;
  return fetchAudioBuffer(baiduUrl);
}

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const rawText = req.nextUrl.searchParams.get("text") ?? "";
  const cleanText = cleanSelectedText(rawText).slice(0, 120);
  if (!cleanText) {
    return NextResponse.json({ error: "text_required" }, { status: 400 });
  }

  const rawLang = req.nextUrl.searchParams.get("lang") ?? "";
  const lang: SourceLang =
    rawLang === "en" || rawLang === "zh" || rawLang === "ja"
      ? rawLang
      : detectSourceLang(cleanText);

  const hash = crypto.createHash("sha256").update(`v1:${lang}:${cleanText.toLowerCase()}`).digest("hex");
  const cacheFile = path.join(SPEAK_CACHE_DIR, `${hash}.mp3`);

  try {
    if (fs.existsSync(cacheFile)) {
      const cachedBuf = fs.readFileSync(cacheFile);
      if (cachedBuf.byteLength >= 256) {
        return new NextResponse(new Uint8Array(cachedBuf), {
          status: 200,
          headers: {
            "Content-Type": "audio/mpeg",
            "Cache-Control": "public, max-age=31536000, immutable",
            "X-Speak-Cache": "HIT"
          }
        });
      }
    }
  } catch {
    // Continue to fetch upstream
  }

  const audioBuf = await fetchPronunciationMp3(cleanText, lang);
  if (!audioBuf) {
    return NextResponse.json({ error: "speak_failed" }, { status: 502 });
  }

  try {
    fs.mkdirSync(SPEAK_CACHE_DIR, { recursive: true });
    fs.writeFileSync(cacheFile, audioBuf);
  } catch {
    // Non-fatal
  }

  return new NextResponse(new Uint8Array(audioBuf), {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Speak-Cache": "MISS"
    }
  });
}
