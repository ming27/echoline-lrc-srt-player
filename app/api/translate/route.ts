import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import {
  cleanSelectedText,
  detectSourceLang,
  isSupportedTargetLang,
  resolveDefaultTargetLang,
  type SourceLang,
  type TargetLang,
  type TranslationResponse
} from "@/lib/translate/lang";

export const runtime = "nodejs";

interface CacheEntry {
  value: TranslationResponse;
  expiresAt: number;
}

const CACHE_MAX_SIZE = 10000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQ = 90;
const DISK_CACHE_PATH =
  process.env.TRANSLATE_CACHE_FILE ||
  path.join(os.tmpdir(), "echoline-web-translate-cache.json");

const translationCache = new Map<string, CacheEntry>();
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();
let diskLoaded = false;
let diskFlushTimer: NodeJS.Timeout | null = null;

function ensureDiskCacheLoaded(): void {
  if (diskLoaded) return;
  diskLoaded = true;
  try {
    if (!fs.existsSync(/*turbopackIgnore: true*/ DISK_CACHE_PATH)) return;
    const raw = fs.readFileSync(/*turbopackIgnore: true*/ DISK_CACHE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Record<string, TranslationResponse>;
    if (!parsed || typeof parsed !== "object") return;
    for (const [k, val] of Object.entries(parsed)) {
      if (val && typeof val.translation === "string") {
        translationCache.set(k, { value: val, expiresAt: Number.MAX_SAFE_INTEGER });
      }
    }
  } catch {
    // Ignore corrupt or inaccessible cache file
  }
}

function scheduleDiskFlush(): void {
  if (diskFlushTimer) return;
  diskFlushTimer = setTimeout(() => {
    diskFlushTimer = null;
    try {
      const out: Record<string, TranslationResponse> = {};
      for (const [k, entry] of translationCache.entries()) {
        out[k] = entry.value;
      }
      fs.mkdirSync(path.dirname(DISK_CACHE_PATH), { recursive: true });
      fs.writeFileSync(DISK_CACHE_PATH, JSON.stringify(out), "utf8");
    } catch {
      // Ignore write failures; in-memory cache still works
    }
  }, 1500);
}

const JOTOBA_LANG_MAP: Partial<Record<TargetLang, string>> = {
  en: "English",
  de: "German",
  es: "Spanish",
  ru: "Russian",
  sv: "Swedish",
  fr: "French",
  nl: "Dutch"
};

const MYMEMORY_LANG_MAP: Record<TargetLang | SourceLang, string> = {
  en: "en",
  zh: "zh-CN",
  "zh-TW": "zh-TW",
  ja: "ja",
  ko: "ko",
  fr: "fr",
  de: "de",
  es: "es",
  ru: "ru",
  pt: "pt",
  it: "it",
  nl: "nl",
  sv: "sv",
  vi: "vi",
  th: "th",
  id: "id"
};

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
    if (rateLimitBuckets.size > 5000) {
      for (const [k, v] of rateLimitBuckets) {
        if (now >= v.resetAt) rateLimitBuckets.delete(k);
      }
    }
    return true;
  }
  if (bucket.count >= RATE_LIMIT_MAX_REQ) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function getCached(key: string): TranslationResponse | null {
  ensureDiskCacheLoaded();
  const hit = translationCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  translationCache.delete(key);
  translationCache.set(key, hit);
  return { ...hit.value, cached: true };
}

function setCached(key: string, value: TranslationResponse): void {
  ensureDiskCacheLoaded();
  if (translationCache.size >= CACHE_MAX_SIZE) {
    const oldest = translationCache.keys().next().value;
    if (oldest) translationCache.delete(oldest);
  }
  translationCache.set(key, {
    value: { ...value, cached: false },
    expiresAt: Number.MAX_SAFE_INTEGER
  });
  scheduleDiskFlush();
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 4500
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        "User-Agent": "EchoLineWeb/1.0 (+https://echoline.ming27.com)",
        ...(init?.headers ?? {})
      }
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface YoudaoJsonApi {
  ec?: {
    word?: {
      phone?: string;
      usphone?: string;
      ukphone?: string;
      prototype?: string;
      trs?: Array<{ pos?: string; tran?: string }>;
    };
  };
  ce?: {
    word?: {
      phone?: string;
      trs?: Array<{ "#text"?: string; "#tran"?: string }>;
    };
  };
  cj?: {
    word?: Array<{
      trs?: Array<{
        tr?: Array<{
          l?: {
            i?: string[];
          };
        }>;
      }>;
    }>;
  };
  simple?: {
    word?: Array<{
      phone?: string;
      usphone?: string;
      "return-phrase"?: string;
    }>;
  };
  fanyi?: {
    tran?: string;
    type?: string;
  };
  web_trans?: {
    "web-translation"?: Array<{
      key?: string;
      trans?: Array<{ value?: string }>;
    }>;
  };
}

interface YoudaoSuggestApi {
  result?: { code?: number };
  data?: {
    entries?: Array<{
      entry?: string;
      explain?: string;
      show?: string;
    }>;
  };
}

interface JotobaResponse {
  words?: Array<{
    reading?: {
      kana?: string;
      kanji?: string;
      furigana?: string;
    };
    senses?: Array<{
      glosses?: string[];
      pos?: Array<string | Record<string, unknown>>;
    }>;
    common?: boolean;
  }>;
}

interface MyMemoryResponse {
  responseStatus?: number;
  responseData?: {
    translatedText?: string;
    match?: number;
  };
  matches?: Array<{
    segment?: string;
    translation?: string;
    quality?: string | number;
    match?: number;
    "created-by"?: string;
  }>;
}

function formatJotobaPos(posList?: Array<string | Record<string, unknown>>): string {
  if (!posList || posList.length === 0) return "";
  const first = posList[0];
  if (typeof first === "string") {
    if (first === "Noun") return "n.";
    if (first === "Adverb") return "adv.";
    if (first === "Expression") return "expr.";
    return first;
  }
  if (first && typeof first === "object") {
    const key = Object.keys(first)[0];
    if (key === "Verb") return "v.";
    if (key === "Adjective") return "adj.";
    return key ?? "";
  }
  return "";
}

async function lookupYoudaoEnToZh(text: string): Promise<Partial<TranslationResponse> | null> {
  const url = `https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4&le=en&q=${encodeURIComponent(text)}`;
  const data = await fetchJsonWithTimeout<YoudaoJsonApi>(url);
  if (!data) return null;

  const ecWord = data.ec?.word;
  const trs = ecWord?.trs ?? [];
  const rawPhone = ecWord?.usphone || ecWord?.phone || ecWord?.ukphone || data.simple?.word?.[0]?.usphone || data.simple?.word?.[0]?.phone || "";
  const reading = rawPhone ? `/${rawPhone.replace(/^\/|\/$/g, "")}/` : undefined;
  const lemma = ecWord?.prototype && ecWord.prototype.toLowerCase() !== text.toLowerCase() ? ecWord.prototype : undefined;

  if (trs.length > 0) {
    const first = trs[0];
    const primary = (first.tran ?? "").trim();
    const rest = trs
      .slice(1, 4)
      .map((item) => [item.pos, item.tran].filter(Boolean).join(" ").trim())
      .filter(Boolean)
      .join("；");
    if (primary) {
      return {
        translation: primary,
        commonMeaning: rest || undefined,
        reading,
        lemma,
        pos: first.pos?.trim() || undefined,
        provider: "youdao-dict"
      };
    }
  }

  const fanyiTran = data.fanyi?.tran?.trim();
  if (fanyiTran && fanyiTran.toLowerCase() !== text.toLowerCase()) {
    return {
      translation: fanyiTran,
      reading,
      lemma,
      provider: "youdao-fanyi"
    };
  }

  const webValues = (data.web_trans?.["web-translation"]?.[0]?.trans ?? [])
    .map((t) => t.value?.trim())
    .filter((v): v is string => Boolean(v));
  if (webValues.length > 0) {
    return {
      translation: webValues[0],
      commonMeaning: webValues.slice(1, 4).join("；") || undefined,
      reading,
      provider: "youdao-web"
    };
  }

  return null;
}

async function lookupYoudaoZhToEn(text: string): Promise<Partial<TranslationResponse> | null> {
  const url = `https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4&le=en&q=${encodeURIComponent(text)}`;
  const data = await fetchJsonWithTimeout<YoudaoJsonApi>(url);
  if (!data) return null;

  const rawPhone = data.ce?.word?.phone || data.simple?.word?.[0]?.phone || "";
  const reading = rawPhone ? rawPhone.trim() : undefined;

  const ceTrs = (data.ce?.word?.trs ?? [])
    .map((item) => item["#text"]?.trim())
    .filter((v): v is string => Boolean(v));

  if (ceTrs.length > 0) {
    return {
      translation: ceTrs[0],
      commonMeaning: ceTrs.slice(1, 5).join("; ") || undefined,
      reading,
      provider: "youdao-ce"
    };
  }

  const webValues = (data.web_trans?.["web-translation"]?.[0]?.trans ?? [])
    .map((t) => t.value?.trim())
    .filter((v): v is string => Boolean(v));
  const fanyiTran = data.fanyi?.tran?.trim();

  if (fanyiTran && fanyiTran.toLowerCase() !== text.toLowerCase()) {
    const extras = webValues.filter((v) => v.toLowerCase() !== fanyiTran.toLowerCase()).slice(0, 3);
    return {
      translation: fanyiTran,
      commonMeaning: extras.length > 0 ? extras.join("; ") : undefined,
      reading,
      provider: "youdao-fanyi"
    };
  }

  if (webValues.length > 0) {
    return {
      translation: webValues[0],
      commonMeaning: webValues.slice(1, 4).join("; ") || undefined,
      reading,
      provider: "youdao-web"
    };
  }

  return null;
}

async function lookupYoudaoJaReading(text: string): Promise<{ reading?: string; explain?: string; pos?: string; lemma?: string } | null> {
  const url = `https://dict.youdao.com/suggest?num=5&doctype=json&le=ja&q=${encodeURIComponent(text)}`;
  const data = await fetchJsonWithTimeout<YoudaoSuggestApi>(url);
  const entries = data?.data?.entries;
  if (!entries || entries.length === 0) return null;

  const exact = entries.find((e) => e.entry === text) ?? entries[0];
  let reading: string | undefined;
  if (exact.show && exact.show.includes("|")) {
    const parts = exact.show.split("|");
    reading = parts[1]?.trim() || undefined;
  }

  let pos: string | undefined;
  let explain = exact.explain?.trim() || "";
  const posMatch = explain.match(/^【([^】]+)】\s*/);
  if (posMatch) {
    pos = posMatch[1].trim();
    explain = explain.slice(posMatch[0].length).trim();
  }

  return {
    reading,
    explain: explain || undefined,
    pos,
    lemma: exact.entry && exact.entry !== text ? exact.entry : undefined
  };
}

async function lookupYoudaoJaToZh(text: string): Promise<Partial<TranslationResponse> | null> {
  const hit = await lookupYoudaoJaReading(text);
  if (hit?.explain) {
    return {
      translation: hit.explain,
      reading: hit.reading,
      pos: hit.pos,
      lemma: hit.lemma,
      provider: "youdao-ja"
    };
  }
  return null;
}

async function lookupYoudaoZhToJa(text: string): Promise<Partial<TranslationResponse> | null> {
  const url = `https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4&le=ja&q=${encodeURIComponent(text)}`;
  const data = await fetchJsonWithTimeout<YoudaoJsonApi>(url);
  if (!data) return null;

  const results: string[] = [];
  for (const wordItem of data.cj?.word ?? []) {
    for (const tr of wordItem.trs ?? []) {
      for (const item of tr.tr ?? []) {
        const line = item.l?.i?.join("").trim();
        if (line && !results.includes(line)) {
          results.push(line);
        }
      }
    }
  }
  if (results.length > 0) {
    return {
      translation: results[0],
      commonMeaning: results.slice(1, 4).join("；") || undefined,
      provider: "youdao-cj"
    };
  }
  return null;
}

async function lookupJotoba(
  text: string,
  targetLang: TargetLang
): Promise<Partial<TranslationResponse> | null> {
  const language = JOTOBA_LANG_MAP[targetLang];
  if (!language) return null;

  const data = await fetchJsonWithTimeout<JotobaResponse>(
    "https://jotoba.de/api/search/words",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: text, language, no_english: targetLang !== "en" })
    },
    4500
  );

  const words = data?.words;
  if (!words || words.length === 0) return null;

  const best =
    words.find((w) => w.reading?.kanji === text || w.reading?.kana === text) ??
    words.find((w) => w.common) ??
    words[0];

  const senses = best.senses ?? [];
  const primaryGlosses = senses[0]?.glosses?.filter(Boolean) ?? [];
  if (primaryGlosses.length === 0) return null;

  const secondaryGlosses = senses
    .slice(1, 4)
    .flatMap((s) => s.glosses?.slice(0, 2) ?? [])
    .filter(Boolean);

  const lemmaCandidate = best.reading?.kanji || best.reading?.kana;
  return {
    translation: primaryGlosses.slice(0, 4).join("; "),
    commonMeaning: secondaryGlosses.length > 0 ? secondaryGlosses.slice(0, 5).join("; ") : undefined,
    reading: best.reading?.kana && best.reading.kana !== text ? best.reading.kana : undefined,
    lemma: lemmaCandidate && lemmaCandidate !== text ? lemmaCandidate : undefined,
    pos: formatJotobaPos(senses[0]?.pos) || undefined,
    provider: "jotoba"
  };
}

async function lookupMyMemory(
  text: string,
  sourceLang: SourceLang,
  targetLang: TargetLang
): Promise<Partial<TranslationResponse> | null> {
  const sl = MYMEMORY_LANG_MAP[sourceLang];
  const tl = MYMEMORY_LANG_MAP[targetLang];
  if (!sl || !tl || sl === tl) return null;

  const emailParam = process.env.MYMEMORY_EMAIL?.trim()
    ? `&de=${encodeURIComponent(process.env.MYMEMORY_EMAIL.trim())}`
    : "";
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`${sl}|${tl}`)}&mt=1${emailParam}`;
  const data = await fetchJsonWithTimeout<MyMemoryResponse>(url, undefined, 5000);
  if (!data || data.responseStatus !== 200) return null;

  const mainText = data.responseData?.translatedText?.trim() ?? "";
  const matches = (data.matches ?? []).filter((m) => {
    const tr = m.translation?.trim();
    return Boolean(tr) && tr!.toLowerCase() !== text.toLowerCase();
  });

  // Prefer higher-quality neural/human matches over noisy low-quality entries
  const sortedMatches = [...matches].sort((a, b) => {
    const aMt = (a["created-by"] ?? "").toUpperCase().includes("MT") ? 1 : 0;
    const bMt = (b["created-by"] ?? "").toUpperCase().includes("MT") ? 1 : 0;
    const qa = Number(a.quality) || 0;
    const qb = Number(b.quality) || 0;
    if (qb !== qa) return qb - qa;
    if (bMt !== aMt) return bMt - aMt;
    return (b.match ?? 0) - (a.match ?? 0);
  });

  const bestText =
    mainText &&
    !mainText.toUpperCase().startsWith("MYMEMORY WARNING") &&
    mainText.toLowerCase() !== text.toLowerCase()
      ? mainText
      : sortedMatches[0]?.translation?.trim() ?? "";

  if (!bestText) return null;

  const extras = Array.from(
    new Set(
      sortedMatches
        .map((m) => m.translation?.trim() ?? "")
        .filter((t) => Boolean(t) && t.toLowerCase() !== bestText.toLowerCase())
    )
  ).slice(0, 3);

  return {
    translation: bestText,
    commonMeaning: extras.length > 0 ? extras.join("; ") : undefined,
    provider: "mymemory"
  };
}

async function resolveSentenceTranslation(
  text: string,
  sourceLang: SourceLang,
  targetLang: TargetLang
): Promise<TranslationResponse | null> {
  // For full subtitle sentences, prefer clean machine translation over dictionary definitions
  const mm = await lookupMyMemory(text, sourceLang, targetLang);
  if (mm && mm.translation) {
    return {
      query: text,
      sourceLang,
      targetLang,
      translation: mm.translation,
      provider: mm.provider,
      cached: false
    };
  }
  return resolveTranslation(text, sourceLang, targetLang);
}

async function resolveTranslation(
  text: string,
  sourceLang: SourceLang,
  targetLang: TargetLang
): Promise<TranslationResponse | null> {
  let result: Partial<TranslationResponse> | null = null;

  if (sourceLang === "en" && targetLang === "zh") {
    result = await lookupYoudaoEnToZh(text);
  } else if (sourceLang === "zh" && targetLang === "en") {
    result = await lookupYoudaoZhToEn(text);
  } else if (sourceLang === "ja" && targetLang === "zh") {
    result = await lookupYoudaoJaToZh(text);
  } else if (sourceLang === "zh" && targetLang === "ja") {
    result = await lookupYoudaoZhToJa(text);
  } else if (sourceLang === "ja" && JOTOBA_LANG_MAP[targetLang]) {
    result = await lookupJotoba(text, targetLang);
  }

  // Fallback to MyMemory for phrases, unsupported dictionary entries, or other browser languages
  if (!result || !result.translation) {
    const mm = await lookupMyMemory(text, sourceLang, targetLang);
    if (mm && mm.translation) {
      result = mm;
      // Enrich Japanese queries with kana reading when using MyMemory (e.g. ja -> ko / vi / th / zh-TW)
      if (sourceLang === "ja" && !result.reading && text.length <= 16) {
        const jaMeta = await lookupYoudaoJaReading(text);
        if (jaMeta?.reading) {
          result.reading = jaMeta.reading;
        }
        if (jaMeta?.lemma && !result.lemma) {
          result.lemma = jaMeta.lemma;
        }
      }
    }
  }

  if (!result || !result.translation) {
    return null;
  }

  return {
    query: text,
    sourceLang,
    targetLang,
    translation: result.translation,
    commonMeaning: result.commonMeaning,
    reading: result.reading,
    lemma: result.lemma,
    pos: result.pos,
    provider: result.provider,
    cached: false
  };
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { error: "rate_limited", message: "Too many translation requests. Please retry shortly." },
      { status: 429 }
    );
  }

  let body: {
    text?: string;
    texts?: string[];
    context?: string;
    sourceLang?: string;
    targetLang?: string;
    browserLanguages?: string[];
  };

  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  // Batch subtitle translation mode (up to 25 lines per request, counts as 1 rate-limit hit)
  if (Array.isArray(body.texts)) {
    const rawList = body.texts.slice(0, 25).map((item) => (typeof item === "string" ? item.trim() : ""));
    if (rawList.length === 0) {
      return NextResponse.json({ error: "texts_required" }, { status: 400 });
    }
    const sample = rawList.filter(Boolean).slice(0, 8).join(" ");
    const sourceLang: SourceLang =
      body.sourceLang === "en" || body.sourceLang === "zh" || body.sourceLang === "ja"
        ? body.sourceLang
        : detectSourceLang(sample, sample);
    const targetLang: TargetLang =
      typeof body.targetLang === "string" && isSupportedTargetLang(body.targetLang)
        ? body.targetLang
        : resolveDefaultTargetLang(sourceLang, body.browserLanguages);

    const translations: string[] = new Array(rawList.length).fill("");
    let cachedCount = 0;
    const pending: Array<{ index: number; text: string; cacheKey: string }> = [];

    for (let i = 0; i < rawList.length; i++) {
      const line = rawList[i];
      if (!line) continue;
      const cleanLine = line.replace(/\s+/g, " ").trim().slice(0, 400);
      const cacheKey = `sent:${sourceLang}:${targetLang}:${cleanLine.toLowerCase()}`;
      const hit = getCached(cacheKey);
      if (hit && hit.translation) {
        translations[i] = hit.translation;
        cachedCount += 1;
      } else {
        pending.push({ index: i, text: cleanLine, cacheKey });
      }
    }

    const concurrency = 4;
    let cursor = 0;
    async function worker() {
      while (cursor < pending.length) {
        const current = pending[cursor++];
        if (!current) break;
        const resolved = await resolveSentenceTranslation(current.text, sourceLang, targetLang);
        if (resolved && resolved.translation) {
          translations[current.index] = resolved.translation;
          setCached(current.cacheKey, resolved);
        } else {
          translations[current.index] = "";
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, () => worker()));

    return NextResponse.json({
      translations,
      sourceLang,
      targetLang,
      cachedCount
    });
  }

  const cleanText = cleanSelectedText(body.text ?? "");
  if (!cleanText) {
    return NextResponse.json({ error: "text_required" }, { status: 400 });
  }

  const contextSentence = typeof body.context === "string" ? body.context.slice(0, 500) : "";
  const sourceLang: SourceLang =
    body.sourceLang === "en" || body.sourceLang === "zh" || body.sourceLang === "ja"
      ? body.sourceLang
      : detectSourceLang(cleanText, contextSentence);

  const targetLang: TargetLang =
    typeof body.targetLang === "string" && isSupportedTargetLang(body.targetLang)
      ? body.targetLang
      : resolveDefaultTargetLang(sourceLang, body.browserLanguages);

  const cacheKey = `${sourceLang}:${targetLang}:${cleanText.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) {
    return NextResponse.json(cached);
  }

  const resolved = await resolveTranslation(cleanText, sourceLang, targetLang);
  if (!resolved) {
    return NextResponse.json(
      { error: "translate_failed", message: "Translation unavailable. Please retry." },
      { status: 502 }
    );
  }

  setCached(cacheKey, resolved);
  return NextResponse.json(resolved);
}
