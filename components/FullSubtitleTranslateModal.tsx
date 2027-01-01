"use client";

import { useMemo, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import type { SubtitleCue } from "@/lib/subtitles/parser";
import {
  detectSourceLang,
  type SourceLang,
  type TargetLang
} from "@/lib/translate/lang";

interface FullSubtitleTranslateModalProps {
  isZh: boolean;
  sourceCues: SubtitleCue[];
  onClose: () => void;
  onTranslated: (
    translatedCues: SubtitleCue[],
    targetLang: TargetLang,
    bilingual: boolean
  ) => void;
}

interface TargetOption {
  code: TargetLang;
  labelZh: string;
  labelEn: string;
}

const TARGET_OPTIONS_BY_SOURCE: Record<SourceLang, TargetOption[]> = {
  en: [
    { code: "zh", labelZh: "简体中文", labelEn: "Chinese (Simplified)" },
    { code: "ja", labelZh: "日本語", labelEn: "Japanese" },
    { code: "zh-TW", labelZh: "繁體中文", labelEn: "Chinese (Traditional)" },
    { code: "ko", labelZh: "한국어", labelEn: "Korean" }
  ],
  zh: [
    { code: "en", labelZh: "English（英语）", labelEn: "English" },
    { code: "ja", labelZh: "日本語（日语）", labelEn: "Japanese" },
    { code: "ko", labelZh: "한국어（韩语）", labelEn: "Korean" }
  ],
  ja: [
    { code: "zh", labelZh: "简体中文", labelEn: "Chinese (Simplified)" },
    { code: "en", labelZh: "English（英语）", labelEn: "English" },
    { code: "zh-TW", labelZh: "繁體中文", labelEn: "Chinese (Traditional)" },
    { code: "ko", labelZh: "한국어", labelEn: "Korean" }
  ]
};

function detectSubtitleSourceLang(cues: SubtitleCue[]): SourceLang {
  const sample = cues
    .map((c) => c.text.trim())
    .filter(Boolean)
    .slice(0, 12)
    .join(" ");
  return detectSourceLang(sample, sample);
}

function sourceLangDisplayName(lang: SourceLang, isZh: boolean): string {
  if (lang === "ja") return isZh ? "日语" : "Japanese";
  if (lang === "zh") return isZh ? "中文" : "Chinese";
  return isZh ? "英文" : "English";
}

const WEB_TR_CACHE_KEY = "echoline_full_subtitle_tr_cache_v1";
const WEB_TR_CACHE_MAX = 2000;
const WEB_TR_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

interface WebTrCacheEntry {
  t: string;
  ts: number;
}

function loadWebTrCache(): Record<string, WebTrCacheEntry> {
  try {
    const raw = window.localStorage.getItem(WEB_TR_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, WebTrCacheEntry>;
    if (!parsed || typeof parsed !== "object") return {};
    const now = Date.now();
    const valid: Record<string, WebTrCacheEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.t === "string" && typeof v.ts === "number" && now - v.ts <= WEB_TR_CACHE_TTL_MS) {
        valid[k] = v;
      }
    }
    return valid;
  } catch {
    return {};
  }
}

function saveWebTrCache(map: Record<string, WebTrCacheEntry>): void {
  try {
    const entries = Object.entries(map);
    const trimmed =
      entries.length > WEB_TR_CACHE_MAX
        ? entries.sort((a, b) => a[1].ts - b[1].ts).slice(entries.length - WEB_TR_CACHE_MAX)
        : entries;
    window.localStorage.setItem(WEB_TR_CACHE_KEY, JSON.stringify(Object.fromEntries(trimmed)));
  } catch {
    // Ignore quota errors
  }
}

function resolveDefaultTargetLang(options: TargetOption[]): TargetLang {
  if (typeof navigator !== "undefined") {
    const raw = (navigator.language || (navigator.languages && navigator.languages[0]) || "").toLowerCase();
    let preferred: TargetLang | null = null;
    if (raw.startsWith("zh-tw") || raw.startsWith("zh-hk") || raw.startsWith("zh-hant")) {
      preferred = options.some((o) => o.code === "zh-TW") ? "zh-TW" : "zh";
    } else if (raw.startsWith("zh")) {
      preferred = "zh";
    } else if (raw.startsWith("en")) {
      preferred = "en";
    } else if (raw.startsWith("ja")) {
      preferred = "ja";
    } else if (raw.startsWith("ko")) {
      preferred = "ko";
    }
    if (preferred && options.some((o) => o.code === preferred)) {
      return preferred;
    }
  }
  const zhOption = options.find((o) => o.code === "zh");
  return zhOption ? zhOption.code : options[0].code;
}

export function FullSubtitleTranslateModal({
  isZh,
  sourceCues,
  onClose,
  onTranslated
}: FullSubtitleTranslateModalProps) {
  const sourceLang = useMemo(() => detectSubtitleSourceLang(sourceCues), [sourceCues]);
  const options = TARGET_OPTIONS_BY_SOURCE[sourceLang];

  const [targetLang, setTargetLang] = useState<TargetLang>(() => resolveDefaultTargetLang(options));
  const [bilingual, setBilingual] = useState<boolean>(true);
  const [running, setRunning] = useState<boolean>(false);
  const [doneCount, setDoneCount] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const abortRef = useRef<AbortController | null>(null);

  const totalCount = sourceCues.length;
  const percent = totalCount > 0 ? Math.min(100, Math.round((doneCount / totalCount) * 100)) : 0;

  async function handleStart() {
    if (running || sourceCues.length === 0) return;
    setRunning(true);
    setDoneCount(0);
    setErrorMsg("");

    const controller = new AbortController();
    abortRef.current = controller;

    const cache = loadWebTrCache();
    const now = Date.now();
    const translatedLines: string[] = new Array(sourceCues.length).fill("");
    const uncachedIndices: number[] = [];

    for (let i = 0; i < sourceCues.length; i++) {
      const clean = sourceCues[i].text.replace(/\r?\n/g, " ").trim();
      if (!clean) continue;
      const key = `${sourceLang}|${targetLang}|${clean}`;
      const hit = cache[key];
      if (hit && now - hit.ts <= WEB_TR_CACHE_TTL_MS && hit.t) {
        translatedLines[i] = hit.t;
      } else {
        uncachedIndices.push(i);
      }
    }

    let completed = sourceCues.length - uncachedIndices.length;
    setDoneCount(completed);

    const batchSize = 15;
    let cacheDirty = false;

    try {
      for (let start = 0; start < uncachedIndices.length; start += batchSize) {
        if (controller.signal.aborted) return;
        const batchIdx = uncachedIndices.slice(start, start + batchSize);
        const texts = batchIdx.map((idx) => sourceCues[idx].text.replace(/\r?\n/g, " ").trim());

        const res = await fetch("/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            texts,
            sourceLang,
            targetLang
          }),
          signal: controller.signal
        });

        if (!res.ok) {
          let detail = "";
          try {
            const errBody = (await res.json()) as { message?: string; error?: string };
            detail = errBody.message || errBody.error || "";
          } catch {
            // ignore
          }
          if (res.status === 429) {
            throw new Error(
              isZh
                ? "翻译请求过于频繁，请稍后几秒再试。"
                : "Too many translation requests. Please retry in a few seconds."
            );
          }
          throw new Error(
            detail ||
              (isZh ? "翻译服务暂时不可用，请稍后重试。" : "Translation service unavailable. Please retry.")
          );
        }

        const data = (await res.json()) as { translations?: string[] };
        const batchOut = Array.isArray(data.translations) ? data.translations : [];
        const saveTs = Date.now();
        for (let i = 0; i < batchIdx.length; i++) {
          const origIdx = batchIdx[i];
          const tr = (batchOut[i] ?? "").trim();
          translatedLines[origIdx] = tr;
          if (tr) {
            cache[`${sourceLang}|${targetLang}|${texts[i]}`] = { t: tr, ts: saveTs };
            cacheDirty = true;
          }
        }
        completed = Math.min(sourceCues.length, completed + batchIdx.length);
        setDoneCount(completed);
      }

      if (cacheDirty) {
        saveWebTrCache(cache);
      }

      if (controller.signal.aborted) return;

      const nextCues: SubtitleCue[] = sourceCues.map((cue, idx) => {
        const orig = cue.text.trim();
        const tr = translatedLines[idx]?.trim() ?? "";
        let nextText = orig;
        if (bilingual) {
          nextText = tr && tr !== orig ? `${orig}\n${tr}` : orig;
        } else {
          nextText = tr || orig;
        }
        return {
          ...cue,
          text: nextText
        };
      });

      onTranslated(nextCues, targetLang, bilingual);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        return;
      }
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isZh
            ? "翻译失败，请稍后重试。"
            : "Translation failed. Please retry."
      );
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }

  function handleClose() {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    onClose();
  }

  return (
    <div className="appModalBackdrop" onClick={handleClose}>
      <div className="appDialog appTranslateModal" onClick={(e) => e.stopPropagation()}>
        <div className="aiModalHeader">
          <h3>{isZh ? "翻译整个字幕" : "Translate Full Subtitles"}</h3>
          <button
            type="button"
            className="appIconBtn aiCloseBtn"
            onClick={handleClose}
            aria-label={isZh ? "关闭" : "Close"}
          >
            <X size={18} />
          </button>
        </div>

        <p className="appTranslateHint">
          {isZh
            ? `检测到当前字幕语言：${sourceLangDisplayName(sourceLang, true)}（共 ${totalCount} 句）`
            : `Detected subtitle language: ${sourceLangDisplayName(sourceLang, false)} (${totalCount} lines)`}
        </p>

        <div className="appTranslateBody">
          <label className="aiField appTranslateLangField">
            <span>{isZh ? "目标语言" : "Target Language"}</span>
            <select
              value={targetLang}
              disabled={running}
              onChange={(e) => setTargetLang(e.target.value as TargetLang)}
            >
              {options.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {isZh ? opt.labelZh : opt.labelEn}
                </option>
              ))}
            </select>
          </label>

          <label className="appTranslateCheckboxRow">
            <input
              type="checkbox"
              checked={bilingual}
              disabled={running}
              onChange={(e) => setBilingual(e.target.checked)}
            />
            <strong>{isZh ? "生成双语字幕" : "Generate bilingual subtitles"}</strong>
          </label>

          <p className="appTranslateNotice">
            {isZh
              ? "仅生成并替换当前界面显示，不会覆盖原生字幕。"
              : "Display-only replacement — your original subtitle file is never overwritten."}
          </p>
        </div>

        {running && (
          <div className="appTranslateProgressBox">
            <div className="appTranslateProgressHead">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Loader2 size={14} className="aiSpin" />
                {isZh
                  ? `正在翻译 ${doneCount} / ${totalCount} 句…`
                  : `Translating ${doneCount} / ${totalCount} lines…`}
              </span>
              <strong>{percent}%</strong>
            </div>
            <div className="appTranslateProgressBar">
              <div style={{ width: `${percent}%` }} />
            </div>
          </div>
        )}

        {errorMsg && <p className="appTranslateError">{errorMsg}</p>}

        <div className="appDialogActions">
          <button type="button" className="appGhostPill" onClick={handleClose}>
            {isZh ? "取消" : "Cancel"}
          </button>
          <button
            type="button"
            className="appPrimaryPill"
            disabled={running || totalCount === 0}
            onClick={handleStart}
          >
            {running
              ? isZh
                ? "翻译中…"
                : "Translating…"
              : isZh
                ? "开始翻译"
                : "Translate"}
          </button>
        </div>
      </div>
    </div>
  );
}
