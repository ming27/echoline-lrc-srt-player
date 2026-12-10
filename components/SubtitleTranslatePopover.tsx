"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Square, Volume2, X } from "lucide-react";
import {
  availableTargetChips,
  detectSourceLang,
  resolveDefaultTargetLang,
  speechLangTag,
  targetLangChipLabel,
  type SourceLang,
  type TargetLang,
  type TranslationResponse
} from "@/lib/translate/lang";
import { getCachedTranslation, setCachedTranslation } from "@/lib/translate/cache";

const SPEAK_CACHE_NAME = "echoline-speak-audio-v1";
const memorySpeakBlobUrls = new Map<string, string>();

async function loadPronunciationAudioUrl(text: string, lang: SourceLang): Promise<string> {
  const key = `${lang}:${text.trim().toLowerCase()}`;
  const memHit = memorySpeakBlobUrls.get(key);
  if (memHit) return memHit;

  const endpoint = `/api/translate/speak?text=${encodeURIComponent(text.trim())}&lang=${encodeURIComponent(lang)}`;

  // Try browser persistent CacheStorage first (zero network call after first play)
  if (typeof window !== "undefined" && "caches" in window) {
    try {
      const cache = await window.caches.open(SPEAK_CACHE_NAME);
      let res = await cache.match(endpoint);
      if (!res) {
        const fetched = await fetch(endpoint);
        if (!fetched.ok) throw new Error(`HTTP ${fetched.status}`);
        await cache.put(endpoint, fetched.clone());
        res = fetched;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      memorySpeakBlobUrls.set(key, url);
      return url;
    } catch {
      // Fall through to direct fetch
    }
  }

  const res = await fetch(endpoint);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  memorySpeakBlobUrls.set(key, url);
  return url;
}

function pickBestSpeechVoice(langTag: string): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const prefix = langTag.split("-")[0].toLowerCase();
  const matching = voices.filter((v) => v.lang.toLowerCase().startsWith(prefix));
  if (!matching.length) return null;

  const preferredKeywords = [
    "natural",
    "neural",
    "google",
    "samantha",
    "alex",
    "daniel",
    "kyoko",
    "o-ren",
    "tingting",
    "ting-ting",
    "sinji",
    "meijia"
  ];
  for (const kw of preferredKeywords) {
    const found = matching.find((v) => v.name.toLowerCase().includes(kw));
    if (found) return found;
  }
  return matching.find((v) => v.lang.toLowerCase() === langTag.toLowerCase()) ?? matching[0];
}

export interface TranslateSelectionAnchor {
  queryText: string;
  contextSentence: string;
  /** Coordinates relative to .appPlayerFrame */
  left: number;
  top: number;
  width: number;
  height: number;
  frameWidth: number;
  frameHeight: number;
}

interface SubtitleTranslatePopoverProps {
  anchor: TranslateSelectionAnchor;
  uiLang: "zh" | "en";
  onClose: () => void;
}

function readBrowserLanguages(): string[] {
  if (typeof navigator === "undefined") return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return [...navigator.languages];
  }
  return navigator.language ? [navigator.language] : [];
}

export function SubtitleTranslatePopover({
  anchor,
  uiLang,
  onClose
}: SubtitleTranslatePopoverProps) {
  const isZh = uiLang === "zh";
  const cardRef = useRef<HTMLDivElement | null>(null);
  const reqIdRef = useRef<number>(0);

  const sourceLang: SourceLang = useMemo(
    () => detectSourceLang(anchor.queryText, anchor.contextSentence),
    [anchor.queryText, anchor.contextSentence]
  );

  const defaultTarget: TargetLang = useMemo(() => {
    const browserLangs = readBrowserLanguages();
    return resolveDefaultTargetLang(sourceLang, browserLangs);
  }, [sourceLang]);

  const targetChips = useMemo(
    () => availableTargetChips(sourceLang, defaultTarget),
    [sourceLang, defaultTarget]
  );

  const [targetLang, setTargetLang] = useState<TargetLang>(defaultTarget);
  const [loading, setLoading] = useState<boolean>(true);
  const [result, setResult] = useState<TranslationResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [speakingLoading, setSpeakingLoading] = useState<boolean>(false);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const speakAudioRef = useRef<HTMLAudioElement | null>(null);

  // Reset target language whenever selected word/source changes
  useEffect(() => {
    setTargetLang(defaultTarget);
  }, [anchor.queryText, anchor.contextSentence, defaultTarget]);

  const runTranslate = useCallback(
    async (nextTarget: TargetLang) => {
      const clean = anchor.queryText.trim();
      if (!clean) return;

      const hit = getCachedTranslation(sourceLang, nextTarget, clean);
      if (hit) {
        setResult(hit);
        setErrorMsg(null);
        setLoading(false);
        return;
      }

      const token = ++reqIdRef.current;
      setLoading(true);
      setErrorMsg(null);

      try {
        const res = await fetch("/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: clean,
            context: anchor.contextSentence,
            sourceLang,
            targetLang: nextTarget,
            browserLanguages: readBrowserLanguages()
          })
        });
        if (token !== reqIdRef.current) return;
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as TranslationResponse;
        if (token !== reqIdRef.current) return;
        setCachedTranslation(sourceLang, nextTarget, clean, data);
        setResult(data);
        setLoading(false);
      } catch {
        if (token !== reqIdRef.current) return;
        setLoading(false);
        setResult(null);
        setErrorMsg(
          isZh ? "翻译失败，请检查网络后重试" : "Translation failed. Please retry."
        );
      }
    },
    [anchor.queryText, anchor.contextSentence, sourceLang, isZh]
  );

  useEffect(() => {
    void runTranslate(targetLang);
  }, [runTranslate, targetLang]);

  // Stop pronunciation audio on unmount
  useEffect(() => {
    return () => {
      if (speakAudioRef.current) {
        speakAudioRef.current.pause();
        speakAudioRef.current = null;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Dismiss on Escape key
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Dismiss on pointer down outside the popover card
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!cardRef.current || !target) return;
      if (!cardRef.current.contains(target)) {
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [onClose]);

  async function handleSpeak() {
    if (speakingLoading) return;
    if (isSpeaking) {
      if (speakAudioRef.current) {
        speakAudioRef.current.pause();
        speakAudioRef.current.currentTime = 0;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      setIsSpeaking(false);
      return;
    }

    setSpeakingLoading(true);
    try {
      const audioUrl = await loadPronunciationAudioUrl(anchor.queryText, sourceLang);
      if (speakAudioRef.current) {
        speakAudioRef.current.pause();
      }
      const audio = new Audio(audioUrl);
      speakAudioRef.current = audio;
      audio.onplay = () => {
        setSpeakingLoading(false);
        setIsSpeaking(true);
      };
      audio.onended = () => setIsSpeaking(false);
      audio.onerror = () => {
        setSpeakingLoading(false);
        setIsSpeaking(false);
      };
      await audio.play();
    } catch {
      setSpeakingLoading(false);
      // Graceful fallback to browser speechSynthesis with best matching voice
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const synth = window.speechSynthesis;
        synth.cancel();
        const tag = speechLangTag(sourceLang);
        const utter = new SpeechSynthesisUtterance(anchor.queryText);
        utter.lang = tag;
        const bestVoice = pickBestSpeechVoice(tag);
        if (bestVoice) utter.voice = bestVoice;
        utter.rate = 0.95;
        utter.onstart = () => setIsSpeaking(true);
        utter.onend = () => setIsSpeaking(false);
        utter.onerror = () => setIsSpeaking(false);
        synth.speak(utter);
      }
    }
  }

  // Compute clamped floating position inside .appPlayerFrame (matching App's _FloatingTranslationOverlay)
  const horizontalMargin = 12;
  const cardWidth = Math.min(344, Math.max(240, anchor.frameWidth - horizontalMargin * 2));
  const targetCenterX = anchor.left + anchor.width / 2;
  const clampedLeft = Math.max(
    horizontalMargin,
    Math.min(targetCenterX - cardWidth / 2, anchor.frameWidth - cardWidth - horizontalMargin)
  );

  const safeTop = 58;
  const spaceAbove = anchor.top - safeTop;
  const showAbove = spaceAbove >= 152;
  const posStyle: React.CSSProperties = showAbove
    ? {
        left: clampedLeft,
        bottom: Math.max(16, anchor.frameHeight - anchor.top + 8),
        width: cardWidth,
        maxHeight: Math.max(136, Math.min(260, spaceAbove - 6))
      }
    : {
        left: clampedLeft,
        top: Math.min(anchor.top + anchor.height + 8, Math.max(safeTop, anchor.frameHeight - 160)),
        width: cardWidth,
        maxHeight: Math.max(
          136,
          Math.min(260, anchor.frameHeight - (anchor.top + anchor.height) - 18)
        )
      };

  return (
    <div
      ref={cardRef}
      className="appTranslatePopover"
      style={posStyle}
      role="dialog"
      aria-label={isZh ? "划词翻译" : "Word translation"}
      onClick={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
    >
      <div className="appTranslateHeader">
        <div className="appTranslateQuery" title={anchor.queryText}>
          {anchor.queryText}
        </div>
        <div className="appTranslateActions">
          <button
            type="button"
            className={`appTranslateIconBtn ${isSpeaking ? "isActive" : ""}`}
            onClick={() => void handleSpeak()}
            title={isZh ? "语音播报" : "Pronounce"}
            aria-label={isZh ? "语音播报" : "Pronounce"}
          >
            {speakingLoading ? (
              <span className="appTranslateSpinner" aria-hidden="true" />
            ) : isSpeaking ? (
              <Square size={14} />
            ) : (
              <Volume2 size={17} />
            )}
          </button>
          <div className="appTranslateChips">
            {targetChips.map((code) => (
              <button
                key={code}
                type="button"
                className={`appTranslateChip ${targetLang === code ? "isSelected" : ""}`}
                onClick={() => {
                  if (code !== targetLang) setTargetLang(code);
                }}
              >
                {targetLangChipLabel(code)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="appTranslateIconBtn"
            onClick={onClose}
            title={isZh ? "关闭" : "Close"}
            aria-label={isZh ? "关闭" : "Close"}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="appTranslateBody">
        {loading ? (
          <div className="appTranslateLoading">
            <span className="appTranslateSpinner" aria-hidden="true" />
            <span>{isZh ? "正在翻译…" : "Translating..."}</span>
          </div>
        ) : errorMsg ? (
          <div className="appTranslateErrorRow">
            <span className="appTranslateError">{errorMsg}</span>
            <button
              type="button"
              className="appTranslateRetryBtn"
              onClick={() => void runTranslate(targetLang)}
            >
              {isZh ? "重试" : "Retry"}
            </button>
          </div>
        ) : result ? (
          <>
            {(result.lemma || result.reading || result.pos) && (
              <div className="appTranslateMeta">
                {result.lemma && result.lemma.toLowerCase() !== anchor.queryText.toLowerCase() && (
                  <span className="appTranslateLemma">
                    {isZh ? "原型" : "Base"}: {result.lemma}
                  </span>
                )}
                {result.reading && <span className="appTranslateReading">{result.reading}</span>}
                {result.pos && <span className="appTranslatePos">{result.pos}</span>}
              </div>
            )}
            <p className="appTranslateMeaning">{result.translation}</p>
            {result.commonMeaning && (
              <p className="appTranslateCommon">
                {isZh ? "常见义" : "Common"}: {result.commonMeaning}
              </p>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
