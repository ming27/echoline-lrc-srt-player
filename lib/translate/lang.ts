export type SourceLang = "en" | "zh" | "ja";

export type TargetLang =
  | "zh"
  | "zh-TW"
  | "en"
  | "ja"
  | "ko"
  | "fr"
  | "de"
  | "es"
  | "ru"
  | "pt"
  | "it"
  | "nl"
  | "sv"
  | "vi"
  | "th"
  | "id";

export interface TranslationResponse {
  query: string;
  sourceLang: SourceLang;
  targetLang: TargetLang;
  translation: string;
  commonMeaning?: string;
  reading?: string;
  lemma?: string;
  pos?: string;
  provider?: string;
  cached?: boolean;
}

const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF\uFF65-\uFF9F]/;
const CJK_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;

export const SUPPORTED_TARGET_LANGS: readonly TargetLang[] = [
  "zh",
  "zh-TW",
  "en",
  "ja",
  "ko",
  "fr",
  "de",
  "es",
  "ru",
  "pt",
  "it",
  "nl",
  "sv",
  "vi",
  "th",
  "id"
] as const;

/**
 * Clean selected text from subtitle lines: trim whitespace, normalize internal
 * spaces, and strip stray outer punctuation while keeping internal apostrophes
 * or hyphens (e.g. "don't", "well-known").
 */
export function cleanSelectedText(raw: string): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  const stripped = collapsed
    .replace(/^[\s"'“”‘’「」『』《》〈〉【】()[\]{}.,!?;:，。！？；：、…·—–-]+/, "")
    .replace(/[\s"'“”‘’「」『』《》〈〉【】()[\]{}.,!?;:，。！？；：、…·—–-]+$/, "")
    .trim();
  const final = stripped || collapsed;
  return final.slice(0, 200);
}

/**
 * Detect whether selected text is Japanese, Chinese, or English.
 * When a pure-Kanji word is selected inside a Japanese subtitle line containing
 * Hiragana/Katakana, treat it as Japanese so kanji compounds translate properly.
 */
export function detectSourceLang(text: string, contextSentence?: string): SourceLang {
  if (KANA_RE.test(text)) {
    return "ja";
  }
  if (CJK_RE.test(text)) {
    if (contextSentence && KANA_RE.test(contextSentence)) {
      return "ja";
    }
    return "zh";
  }
  return "en";
}

/**
 * Normalize a browser BCP-47 language tag (e.g. "zh-CN", "en-US", "ko-KR", "fr")
 * to a supported TargetLang, or null if unsupported.
 */
export function normalizeBrowserTargetLang(rawLocale: string | undefined | null): TargetLang | null {
  if (!rawLocale) return null;
  const norm = rawLocale.trim().toLowerCase().replace(/_/g, "-");
  if (!norm) return null;

  if (norm === "zh-tw" || norm === "zh-hk" || norm === "zh-mo" || norm.startsWith("zh-hant")) {
    return "zh-TW";
  }
  if (norm === "zh" || norm.startsWith("zh-")) {
    return "zh";
  }

  const base = norm.split("-")[0];
  switch (base) {
    case "en":
      return "en";
    case "ja":
    case "jp":
      return "ja";
    case "ko":
      return "ko";
    case "fr":
      return "fr";
    case "de":
      return "de";
    case "es":
      return "es";
    case "ru":
      return "ru";
    case "pt":
      return "pt";
    case "it":
      return "it";
    case "nl":
      return "nl";
    case "sv":
      return "sv";
    case "vi":
      return "vi";
    case "th":
      return "th";
    case "id":
      return "id";
    default:
      return null;
  }
}

export function isSupportedTargetLang(code: string): code is TargetLang {
  return (SUPPORTED_TARGET_LANGS as readonly string[]).includes(code);
}

/**
 * Resolve default target language using the unified browser-language standard:
 * - Pick the first supported browser preferred language (excluding the detected source language).
 * - If no supported browser language matches, fall back to English ("en")
 *   (or Chinese "zh" when the selected source text itself is English).
 */
export function resolveDefaultTargetLang(
  sourceLang: SourceLang,
  browserLanguages?: readonly string[] | null
): TargetLang {
  if (browserLanguages && browserLanguages.length > 0) {
    for (const raw of browserLanguages) {
      const mapped = normalizeBrowserTargetLang(raw);
      if (!mapped) continue;
      if (mapped === sourceLang) continue;
      if (sourceLang === "zh" && (mapped === "zh" || mapped === "zh-TW")) continue;
      return mapped;
    }
  }
  return sourceLang === "en" ? "zh" : "en";
}

/**
 * Target language chips shown in the floating translation popover.
 * Always places the resolved default first and excludes the source language.
 */
export function availableTargetChips(
  sourceLang: SourceLang,
  defaultTarget: TargetLang
): TargetLang[] {
  const candidates: TargetLang[] =
    sourceLang === "en"
      ? [defaultTarget, "zh", "ja"]
      : sourceLang === "zh"
      ? [defaultTarget, "en", "ja"]
      : [defaultTarget, "zh", "en"];

  const out: TargetLang[] = [];
  for (const code of candidates) {
    if (code === sourceLang) continue;
    if (sourceLang === "zh" && (code === "zh" || code === "zh-TW")) continue;
    // Avoid showing both zh and zh-TW at the same time
    if (code === "zh" && out.includes("zh-TW")) continue;
    if (!out.includes(code)) {
      out.push(code);
    }
  }
  return out.slice(0, 3);
}

export function targetLangChipLabel(code: TargetLang): string {
  switch (code) {
    case "zh":
      return "中";
    case "zh-TW":
      return "繁";
    case "en":
      return "EN";
    case "ja":
      return "日";
    case "ko":
      return "한";
    case "fr":
      return "FR";
    case "de":
      return "DE";
    case "es":
      return "ES";
    case "ru":
      return "RU";
    case "pt":
      return "PT";
    case "it":
      return "IT";
    case "nl":
      return "NL";
    case "sv":
      return "SV";
    case "vi":
      return "VI";
    case "th":
      return "TH";
    case "id":
      return "ID";
  }
}

export function speechLangTag(sourceLang: SourceLang): string {
  switch (sourceLang) {
    case "ja":
      return "ja-JP";
    case "zh":
      return "zh-CN";
    case "en":
      return "en-US";
  }
}
