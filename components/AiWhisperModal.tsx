"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Cpu, Download, Sparkles, X } from "lucide-react";
import {
  getWhisperModelCachedSync,
  isWhisperModelCached
} from "@/lib/ai/browserWhisper";
import {
  getTinyAsrModelCachedSync,
  isTinyAsrModelCached,
  type WebAsrEngine
} from "@/lib/ai/browserTinyAsr";
import { detectLanguageFromCues } from "@/lib/ai/subtitleTextAligner";
import type { SubtitleCue } from "@/lib/subtitles/parser";

const ENGINE_STORAGE_KEY = "echoline_web_asr_engine_v1";

const LANGUAGES = [
  { code: "auto", zh: "自动检测语言", en: "Auto detect" },
  { code: "en", zh: "英语 (English)", en: "English" },
  { code: "zh", zh: "中文 (Chinese)", en: "Chinese" },
  { code: "ja", zh: "日语 (日本語)", en: "Japanese" },
  { code: "ko", zh: "韩语 (한국어)", en: "Korean" },
  { code: "es", zh: "西班牙语 (Español)", en: "Spanish" },
  { code: "fr", zh: "法语 (Français)", en: "French" },
  { code: "de", zh: "德语 (Deutsch)", en: "German" }
] as const;

function readSavedEngine(): WebAsrEngine {
  if (typeof window === "undefined") return "tinyasr";
  try {
    const raw = window.localStorage.getItem(ENGINE_STORAGE_KEY);
    if (raw === "whisper" || raw === "tinyasr") return raw;
  } catch {
    // ignore
  }
  return "tinyasr";
}

export function AiWhisperModal({
  isZh,
  mode = "generate",
  existingCues = [],
  onClose,
  onStart
}: {
  isZh: boolean;
  mode?: "generate" | "align";
  existingCues?: SubtitleCue[];
  onClose: () => void;
  onStart: (params: { engine: WebAsrEngine; language: string; mode: "generate" | "align" }) => void;
}) {
  const isAlign = mode === "align" && existingCues.length > 0;
  const [engine, setEngine] = useState<WebAsrEngine>(readSavedEngine);
  const [language, setLanguage] = useState<string>(() =>
    isAlign ? detectLanguageFromCues(existingCues) ?? "auto" : "auto"
  );
  const [tinyCached, setTinyCached] = useState<boolean>(() =>
    getTinyAsrModelCachedSync(language)
  );
  const [whisperCached, setWhisperCached] = useState<boolean>(() =>
    getWhisperModelCachedSync()
  );

  useEffect(() => {
    let active = true;
    void isWhisperModelCached().then((cached) => {
      if (active) setWhisperCached(cached);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void isTinyAsrModelCached(language).then((cached) => {
      if (active) setTinyCached(cached);
    });
    return () => {
      active = false;
    };
  }, [language]);

  function selectEngine(next: WebAsrEngine) {
    setEngine(next);
    try {
      window.localStorage.setItem(ENGINE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }

  function handleStart() {
    try {
      window.localStorage.setItem(ENGINE_STORAGE_KEY, engine);
    } catch {
      // ignore
    }
    onStart({ engine, language, mode: isAlign ? "align" : "generate" });
  }

  const selectedCached = engine === "tinyasr" ? tinyCached : whisperCached;

  const primaryButtonLabel = (() => {
    if (!selectedCached) {
      return isAlign
        ? isZh
          ? "下载并开始校验"
          : "Download & Align"
        : isZh
        ? "下载并生成字幕"
        : "Download & Generate";
    }
    return isAlign
      ? isZh
        ? "开始文本校验对齐"
        : "Start Text Alignment"
      : isZh
      ? "开始本地生成"
      : "Generate Locally";
  })();

  return (
    <div className="appModalBackdrop" onClick={onClose}>
      <div className="appDialog aiTranscribeDialog" onClick={(e) => e.stopPropagation()}>
        <div className="aiModalHeader">
          <div className="aiModalTitleWrap">
            <h3>
              {isAlign
                ? isZh
                  ? "文本校验对齐"
                  : "Offline Text Alignment"
                : isZh
                ? "AI 语音本地生成字幕"
                : "Offline AI Subtitle Generation"}
            </h3>
          </div>
          <button
            type="button"
            className="appIconBtn aiCloseBtn"
            onClick={onClose}
            aria-label={isZh ? "关闭" : "Close"}
          >
            <X size={18} />
          </button>
        </div>

        <p className="aiTrackName">
          {isAlign
            ? isZh
              ? "保留当前文本，使用本地离线模型重新校验时间轴"
              : "Keep current text and recalibrate timestamps with local offline model"
            : isZh
            ? "使用本地离线模型逐行生成字幕"
            : "Generate subtitles line by line with local offline models"}
        </p>

        <div className="aiSectionBody">
          <div className="aiModelPicker" role="radiogroup" aria-label={isZh ? "选择识别模型" : "Select ASR Model"}>
            <button
              type="button"
              role="radio"
              aria-checked={engine === "tinyasr"}
              className={`aiModelCard aiModelOption ${engine === "tinyasr" ? "isSelected" : ""}`}
              onClick={() => selectEngine("tinyasr")}
            >
              <div className="aiModelTop">
                <strong className="aiModelTitleRow">
                  <Sparkles size={14} className="aiSparkleIcon" />
                  <span>TinyASR</span>
                  <span className="aiRecBadge">{isZh ? "推荐" : "Fast"}</span>
                </strong>
                {tinyCached ? (
                  <span className="aiModelSize isReady">
                    <CheckCircle2 size={13} />
                    {isZh ? "已缓存" : "Ready"}
                  </span>
                ) : (
                  <span className="aiModelSize">
                    <Download size={13} />
                    {isZh ? "约 35 MB" : "~35 MB"}
                  </span>
                )}
              </div>
              <span className="aiModelDesc">
                {isZh
                  ? "轻量高速，支持边识别边逐行逐字显示，适合快速对比与长音频。"
                  : "Lightweight & fast with real-time line-by-line streaming recognition."}
              </span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={engine === "whisper"}
              className={`aiModelCard aiModelOption ${engine === "whisper" ? "isSelected" : ""}`}
              onClick={() => selectEngine("whisper")}
            >
              <div className="aiModelTop">
                <strong className="aiModelTitleRow">
                  <Cpu size={14} className="aiSparkleIcon" />
                  <span>Whisper Base</span>
                </strong>
                {whisperCached ? (
                  <span className="aiModelSize isReady">
                    <CheckCircle2 size={13} />
                    {isZh ? "已缓存" : "Ready"}
                  </span>
                ) : (
                  <span className="aiModelSize">
                    <Download size={13} />
                    {isZh ? "约 100 MB" : "~100 MB"}
                  </span>
                )}
              </div>
              <span className="aiModelDesc">
                {isZh
                  ? "经典多语言离线模型，适合作为识别效果对比。"
                  : "Classic multilingual offline model for comparison."}
              </span>
            </button>
          </div>

          <label className="aiField">
            <span>{isZh ? "音频语言" : "Audio Language"}</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {isZh ? l.zh : l.en}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="appDialogActions">
          <button type="button" className="appGhostPill" onClick={onClose}>
            {isZh ? "取消" : "Cancel"}
          </button>
          <button
            type="button"
            className="appPrimaryPill"
            onClick={handleStart}
          >
            {primaryButtonLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
