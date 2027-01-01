"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  Clock,
  Download,
  Eye,
  EyeOff,
  FastForward,
  FileAudio,
  FileCheck2,
  FileText,
  FolderOpen,
  Languages,
  Layers,
  ListMusic,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Rewind,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Timer,
  Trash2,
  X
} from "lucide-react";
import {
  createCueId,
  detectSubtitleFormat,
  findActiveCueIndex,
  formatLrcTimestamp,
  formatSrtTimestamp,
  formatVttTimestamp,
  normalizeCuesEndTimes,
  parseFlexibleTimestamp,
  parseSubtitles,
  serializePlainText,
  serializeSubtitles,
  shiftCues,
  type SubtitleCue,
  type SubtitleFormat
} from "@/lib/subtitles/parser";
import {
  getAudioBlob,
  loadPlayerSession,
  pruneAudioBlobs,
  putAudioBlob,
  savePlayerSession,
  type CachedPlayMode,
  type WebSubtitleTrack
} from "@/lib/subtitles/playerCache";
import { cleanSelectedText, type TargetLang } from "@/lib/translate/lang";
import {
  SubtitleTranslatePopover,
  type TranslateSelectionAnchor
} from "@/components/SubtitleTranslatePopover";
import { AiWhisperModal } from "@/components/AiWhisperModal";
import { FullSubtitleTranslateModal } from "@/components/FullSubtitleTranslateModal";
import {
  transcribeWithTinyAsr,
  type WebAsrEngine
} from "@/lib/ai/browserTinyAsr";
import { transcribeWithWhisperBase } from "@/lib/ai/browserWhisper";
import { alignSubtitlesWithWhisper } from "@/lib/ai/subtitleTextAligner";
import type { ReactNode } from "react";

type SiteLang = "zh" | "en";

interface WebTrack {
  id: string;
  title: string;
  audioName: string;
  audioUrl: string;
  hasAudioBlob: boolean;
  subtitleName: string | null;
  subtitleFormat: SubtitleFormat;
  cues: SubtitleCue[];
  subtitleTracks: WebSubtitleTrack[];
  activeSubtitleTrackId: string | null;
}

const RATES = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0] as const;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|flac|opus|webm)$/i;
const SUB_EXT_RE = /\.(lrc|srt|vtt)$/i;
const FREE_TRIAL_STORAGE_KEY = "echoline_free_trial_v1";
const FREE_AI_TRIAL_LIMIT = 10;
const FREE_EXPORT_TRIAL_LIMIT = 3;
const FREE_AI_MAX_DURATION_MS = 3 * 60 * 1000;

let subtitleTrackUid = Date.now();
function nextSubtitleTrackId(): string {
  subtitleTrackUid += 1;
  return `sub-${subtitleTrackUid}`;
}

function buildSubtitleLabel(fileName: string | null, format: SubtitleFormat): string {
  if (fileName && fileName.trim()) {
    return fileName.trim();
  }
  return format.toUpperCase();
}

function resolveActiveSubtitleTrack(track: WebTrack | null): WebSubtitleTrack | null {
  if (!track || track.subtitleTracks.length === 0) return null;
  if (track.activeSubtitleTrackId) {
    const found = track.subtitleTracks.find((s) => s.id === track.activeSubtitleTrackId);
    if (found) return found;
  }
  return track.subtitleTracks[0] ?? null;
}

function getLangDisplayLabel(targetLang: TargetLang, isZh: boolean): string {
  if (targetLang === "zh") return isZh ? "中文" : "Chinese";
  if (targetLang === "ja") return isZh ? "日语" : "Japanese";
  return isZh ? "英文" : "English";
}

const PLAYER_TITLE_ZH = "EchoLine Web LRC / SRT 字幕播放器 – 免费本地音频同步、微调与导出";
const PLAYER_TITLE_EN = "Free Online LRC & SRT Audio Player – Synced Subtitles & Timestamp Editor | EchoLine";

let trackUid = Date.now();
function nextTrackId(): string {
  trackUid += 1;
  return `track-${trackUid}`;
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

function formatClock(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatClockMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const m = Math.floor(safe / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const rem = safe % 1000;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(rem).padStart(3, "0")}`;
}

function formatRateLabel(rate: number): string {
  if (rate === 1 || rate === 2) return rate.toFixed(1);
  return String(rate);
}

export function AppStyleWebPlayer({
  initialLang = "zh",
  autoDetectBrowserLang = false,
  proOnly = false,
  allowAiAndExport = true,
  heroTag,
  heroTitle,
  heroLead,
  preserveDocumentTitle = false,
  skipDefaultJsonLd = false,
  extraSeoSection
}: {
  initialLang?: SiteLang;
  autoDetectBrowserLang?: boolean;
  proOnly?: boolean;
  allowAiAndExport?: boolean;
  heroTag?: string;
  heroTitle?: string;
  heroLead?: string;
  preserveDocumentTitle?: boolean;
  skipDefaultJsonLd?: boolean;
  extraSeoSection?: ReactNode;
}) {
  const [lang, setLang] = useState<SiteLang>(initialLang);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const isZh = lang === "zh";

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playerFrameRef = useRef<HTMLDivElement | null>(null);
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const subtitleOnlyInputRef = useRef<HTMLInputElement | null>(null);
  const lineRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Subtitle word-selection auto-translate (matching App's FloatingTranslationController)
  const [translateAnchor, setTranslateAnchor] = useState<TranslateSelectionAnchor | null>(null);
  const translateDebounceRef = useRef<number | null>(null);
  const pausedByTranslateRef = useRef<boolean>(false);
  const suppressNextSeekRef = useRef<boolean>(false);
  const lastTranslateKeyRef = useRef<string>("");

  const [cacheHydrated, setCacheHydrated] = useState<boolean>(false);
  const pendingRestoreSeekRef = useRef<number | null>(null);
  const lastSavedPosAtRef = useRef<number>(0);

  const [playlist, setPlaylist] = useState<WebTrack[]>([]);
  const [currentTrackIndex, setCurrentTrackIndex] = useState<number>(-1);
  const [showPlaylistDrawer, setShowPlaylistDrawer] = useState<boolean>(false);
  const [showImportSheet, setShowImportSheet] = useState<boolean>(false);
  const [showDownloadSheet, setShowDownloadSheet] = useState<boolean>(false);
  const [showAiModal, setShowAiModal] = useState<boolean>(false);
  const [showFullTranslateModal, setShowFullTranslateModal] = useState<boolean>(false);
  const [proUpgradeFeature, setProUpgradeFeature] = useState<
    "ai" | "aiDuration" | "export" | null
  >(null);
  const [freeTrialUsage, setFreeTrialUsage] = useState<{ aiUsed: number; exportUsed: number }>({
    aiUsed: 0,
    exportUsed: 0
  });
  const [aiModalMode, setAiModalMode] = useState<"generate" | "align">("generate");
  const [showAiMenu, setShowAiMenu] = useState<boolean>(false);
  const aiMenuRef = useRef<HTMLDivElement | null>(null);
  const [showSpeedMenu, setShowSpeedMenu] = useState<boolean>(false);
  const [showLoopDialog, setShowLoopDialog] = useState<boolean>(false);
  const [showSaveDialog, setShowSaveDialog] = useState<boolean>(false);
  const [showDiscardDialog, setShowDiscardDialog] = useState<boolean>(false);
  const [draggingOver, setDraggingOver] = useState<boolean>(false);

  const [positionMs, setPositionMs] = useState<number>(0);
  const [durationMs, setDurationMs] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [rate, setRate] = useState<number>(1.0);
  const [playMode, setPlayMode] = useState<CachedPlayMode>("sequential");
  const [lyricsVisible, setLyricsVisible] = useState<boolean>(true);

  // Single sentence loop (matching App: tap cycles 1->2->3->4->5->off, long press customizes)
  const [loopEnabled, setLoopEnabled] = useState<boolean>(false);
  const [loopCount, setLoopCount] = useState<number>(1);
  const [loopRemaining, setLoopRemaining] = useState<number>(0);
  const [loopIntervalSec, setLoopIntervalSec] = useState<number>(1);
  const [loopTargetId, setLoopTargetId] = useState<string>("");
  const [loopKeepAcrossSentences, setLoopKeepAcrossSentences] = useState<boolean>(false);
  const [loopDraftCount, setLoopDraftCount] = useState<string>("1");
  const [loopDraftInterval, setLoopDraftInterval] = useState<string>("1");
  const [loopDraftKeep, setLoopDraftKeep] = useState<boolean>(false);
  const loopPauseTimerRef = useRef<number | null>(null);
  const loopWaitingRef = useRef<boolean>(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef<boolean>(false);

  // Subtitle editing mode (matching App)
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [editingIndex, setEditingIndex] = useState<number>(0);
  const [draftCues, setDraftCues] = useState<SubtitleCue[]>([]);
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [toast, setToast] = useState<string>("");

  // Live streaming ASR state (matches App: modal closes immediately, original cues preserved for rollback,
  // progress bar + line-by-line char-by-char typewriter shown in subtitle area)
  const [liveTranscription, setLiveTranscription] = useState<{
    trackId: string;
    mode: "generate" | "align";
    engine: WebAsrEngine;
    stage: "decoding" | "loading" | "transcribing";
    percent: number;
    cues: SubtitleCue[];
  } | null>(null);
  const [liveCompletedLines, setLiveCompletedLines] = useState<number>(0);
  const [liveVisibleChars, setLiveVisibleChars] = useState<number>(0);
  const liveAbortRef = useRef<AbortController | null>(null);
  const liveScrollRef = useRef<HTMLDivElement | null>(null);

  const currentTrack =
    currentTrackIndex >= 0 && currentTrackIndex < playlist.length
      ? playlist[currentTrackIndex]
      : null;

  useEffect(() => {
    if (!showAiMenu) return;
    const onPointerDown = (evt: MouseEvent) => {
      if (aiMenuRef.current && !aiMenuRef.current.contains(evt.target as Node)) {
        setShowAiMenu(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [showAiMenu]);

  const activeSubtitleTrack = useMemo(
    () => resolveActiveSubtitleTrack(currentTrack),
    [currentTrack]
  );
  const subtitleTracks = currentTrack?.subtitleTracks ?? [];
  const activeSubtitleIndex = activeSubtitleTrack
    ? subtitleTracks.findIndex((s) => s.id === activeSubtitleTrack.id)
    : -1;
  const activeCues = isEditing
    ? draftCues
    : activeSubtitleTrack?.cues ?? currentTrack?.cues ?? [];
  const activeFormat: SubtitleFormat =
    activeSubtitleTrack?.format ?? currentTrack?.subtitleFormat ?? "lrc";
  const isTimedRangeFormat = activeFormat === "srt" || activeFormat === "vtt";
  const originalSubtitleTrack = useMemo(
    () => subtitleTracks.find((s) => !s.isTranslation) ?? subtitleTracks[0] ?? null,
    [subtitleTracks]
  );

  const currentSentenceIndex = useMemo(
    () => findActiveCueIndex(activeCues, positionMs, activeFormat),
    [activeCues, positionMs, activeFormat]
  );

  const currentSentence =
    currentSentenceIndex >= 0 && currentSentenceIndex < activeCues.length
      ? activeCues[currentSentenceIndex]
      : null;

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? "" : prev));
    }, 2400);
  };

  useEffect(() => {
    if (allowAiAndExport) return;
    try {
      const raw = window.localStorage.getItem(FREE_TRIAL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { aiUsed?: unknown; exportUsed?: unknown };
        setFreeTrialUsage({
          aiUsed: typeof parsed.aiUsed === "number" && parsed.aiUsed > 0 ? parsed.aiUsed : 0,
          exportUsed:
            typeof parsed.exportUsed === "number" && parsed.exportUsed > 0 ? parsed.exportUsed : 0
        });
      }
    } catch {
      // ignore
    }
  }, [allowAiAndExport]);

  const aiTrialRemaining = Math.max(0, FREE_AI_TRIAL_LIMIT - freeTrialUsage.aiUsed);
  const exportTrialRemaining = Math.max(0, FREE_EXPORT_TRIAL_LIMIT - freeTrialUsage.exportUsed);

  function consumeFreeTrial(kind: "ai" | "export"): number {
    if (allowAiAndExport) return Number.POSITIVE_INFINITY;
    let remainingAfter = 0;
    setFreeTrialUsage((prev) => {
      const next =
        kind === "ai"
          ? { ...prev, aiUsed: prev.aiUsed + 1 }
          : { ...prev, exportUsed: prev.exportUsed + 1 };
      remainingAfter =
        kind === "ai"
          ? Math.max(0, FREE_AI_TRIAL_LIMIT - next.aiUsed)
          : Math.max(0, FREE_EXPORT_TRIAL_LIMIT - next.exportUsed);
      try {
        window.localStorage.setItem(FREE_TRIAL_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    return remainingAfter;
  }

  function guardAiWhisperOpen(): boolean {
    if (allowAiAndExport) return true;
    if (aiTrialRemaining <= 0) {
      setProUpgradeFeature("ai");
      return false;
    }
    if (durationMs > FREE_AI_MAX_DURATION_MS) {
      setProUpgradeFeature("aiDuration");
      return false;
    }
    return true;
  }

  function guardFullTranslateOpen(): boolean {
    if (allowAiAndExport) return true;
    if (aiTrialRemaining <= 0) {
      setProUpgradeFeature("ai");
      return false;
    }
    return true;
  }

  // Keep URL language authoritative on /web-player vs /en/web-player;
  // on self-hosted root `/`, respect saved preference or browser language.
  useEffect(() => {
    if (autoDetectBrowserLang) {
      try {
        const saved =
          window.localStorage.getItem("echoline_manual_lang") ||
          window.localStorage.getItem("echoline_site_lang");
        if (saved === "zh" || saved === "en") {
          setLang(saved);
          return;
        }
      } catch {
        // ignore
      }
      const browserLang = (navigator.language || "").toLowerCase();
      setLang(browserLang.startsWith("zh") ? "zh" : "en");
      return;
    }
    setLang(initialLang);
  }, [initialLang, autoDetectBrowserLang]);

  useEffect(() => {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    if (!preserveDocumentTitle) {
      document.title = lang === "zh" ? PLAYER_TITLE_ZH : PLAYER_TITLE_EN;
    }
  }, [lang, preserveDocumentTitle]);

  function toggleLang() {
    const next: SiteLang = lang === "zh" ? "en" : "zh";
    try {
      window.localStorage.setItem("echoline_manual_lang", next);
      window.localStorage.removeItem("echoline_site_lang");
    } catch {
      // ignore
    }
    const targetPath = next === "en" ? "/en/web-player" : "/web-player";
    if (window.location.pathname !== targetPath) {
      window.location.href = targetPath;
      return;
    }
    setLang(next);
  }

  // Hydrate cached playlist, audio blobs, subtitles, and playback position from IndexedDB
  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      const cached = await loadPlayerSession();
      if (cancelled) return;
      if (cached && Array.isArray(cached.tracks) && cached.tracks.length > 0) {
        const restoredTracks: WebTrack[] = [];
        for (const meta of cached.tracks) {
          let audioUrl = "";
          let hasBlob = false;
          if (meta.hasAudioBlob) {
            const blob = await getAudioBlob(meta.id);
            if (blob) {
              audioUrl = URL.createObjectURL(blob);
              hasBlob = true;
            }
          }
          const restoredTracksList: WebSubtitleTrack[] =
            Array.isArray(meta.subtitleTracks) && meta.subtitleTracks.length > 0
              ? meta.subtitleTracks
              : meta.cues && meta.cues.length > 0
              ? [
                  {
                    id: nextSubtitleTrackId(),
                    label: buildSubtitleLabel(meta.subtitleName, meta.subtitleFormat),
                    fileName: meta.subtitleName,
                    format: meta.subtitleFormat,
                    cues: meta.cues
                  }
                ]
              : [];
          const activeSubId =
            meta.activeSubtitleTrackId &&
            restoredTracksList.some((s) => s.id === meta.activeSubtitleTrackId)
              ? meta.activeSubtitleTrackId
              : restoredTracksList[0]?.id ?? null;
          const activeSub =
            restoredTracksList.find((s) => s.id === activeSubId) ?? restoredTracksList[0] ?? null;
          restoredTracks.push({
            id: meta.id,
            title: meta.title,
            audioName: meta.audioName,
            audioUrl,
            hasAudioBlob: hasBlob,
            subtitleName: activeSub?.fileName ?? meta.subtitleName,
            subtitleFormat: activeSub?.format ?? meta.subtitleFormat,
            cues: activeSub?.cues ?? meta.cues ?? [],
            subtitleTracks: restoredTracksList,
            activeSubtitleTrackId: activeSubId
          });
        }
        if (cancelled) {
          for (const tr of restoredTracks) {
            if (tr.audioUrl) URL.revokeObjectURL(tr.audioUrl);
          }
          return;
        }
        const safeIdx =
          cached.currentTrackIndex >= 0 && cached.currentTrackIndex < restoredTracks.length
            ? cached.currentTrackIndex
            : 0;
        setPlaylist(restoredTracks);
        setCurrentTrackIndex(safeIdx);
        setRate(cached.rate || 1.0);
        setPlayMode(cached.playMode || "sequential");
        setLoopCount(cached.loopCount || 1);
        setLoopIntervalSec(cached.loopIntervalSec ?? 1);
        setLoopKeepAcrossSentences(cached.loopKeepAcrossSentences ?? false);
        setLyricsVisible(cached.lyricsVisible ?? true);
        if (cached.positionMs > 0) {
          setPositionMs(cached.positionMs);
          pendingRestoreSeekRef.current = cached.positionMs;
        }
      }
      setCacheHydrated(true);
    }

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist playlist, subtitles & player settings to IndexedDB whenever they change
  const persistSessionSnapshot = (overridePosMs?: number) => {
    if (!cacheHydrated) return;
    void savePlayerSession({
      tracks: playlist.map((tr) => ({
        id: tr.id,
        title: tr.title,
        audioName: tr.audioName,
        hasAudioBlob: tr.hasAudioBlob,
        subtitleName: tr.subtitleName,
        subtitleFormat: tr.subtitleFormat,
        cues: tr.cues,
        subtitleTracks: tr.subtitleTracks,
        activeSubtitleTrackId: tr.activeSubtitleTrackId
      })),
      currentTrackIndex,
      positionMs: overridePosMs ?? positionMs,
      rate,
      playMode,
      loopCount,
      loopIntervalSec,
      loopKeepAcrossSentences,
      lyricsVisible
    });
  };

  useEffect(() => {
    if (!cacheHydrated) return;
    persistSessionSnapshot();
  }, [
    cacheHydrated,
    playlist,
    currentTrackIndex,
    rate,
    playMode,
    loopCount,
    loopIntervalSec,
    loopKeepAcrossSentences,
    lyricsVisible
  ]);

  // Save latest position before leaving page / switching tabs
  useEffect(() => {
    if (!cacheHydrated) return;
    const flush = () => {
      const nowMs = audioRef.current ? Math.round(audioRef.current.currentTime * 1000) : positionMs;
      persistSessionSnapshot(nowMs);
    };
    const onVisChange = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  });

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute("webkitdirectory", "");
      folderInputRef.current.setAttribute("directory", "");
    }
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.playbackRate = rate;
    }
  }, [rate]);

  useEffect(() => {
    return () => {
      if (loopPauseTimerRef.current) window.clearTimeout(loopPauseTimerRef.current);
      if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
      if (translateDebounceRef.current) window.clearTimeout(translateDebounceRef.current);
      liveAbortRef.current?.abort();
    };
  }, []);

  // Typewriter progression for live streaming subtitles (line-by-line + char-by-char)
  useEffect(() => {
    if (!liveTranscription || liveTranscription.cues.length === 0) return;
    const total = liveTranscription.cues.length;
    if (liveCompletedLines >= total) return;

    const currentText = liveTranscription.cues[liveCompletedLines]?.text ?? "";
    const backlog = total - liveCompletedLines;
    const stepChars = backlog > 4 ? 4 : backlog > 2 ? 2 : 1;

    const timer = window.setTimeout(() => {
      if (liveVisibleChars + stepChars >= currentText.length) {
        setLiveCompletedLines((n) => n + 1);
        setLiveVisibleChars(0);
      } else {
        setLiveVisibleChars((c) => c + stepChars);
      }
    }, 26);

    return () => window.clearTimeout(timer);
  }, [liveTranscription, liveCompletedLines, liveVisibleChars]);

  useEffect(() => {
    if (!liveTranscription || !liveScrollRef.current) return;
    liveScrollRef.current.scrollTop = liveScrollRef.current.scrollHeight;
  }, [liveTranscription?.cues.length, liveCompletedLines, liveVisibleChars]);

  function cancelWebTranscription() {
    liveAbortRef.current?.abort();
    liveAbortRef.current = null;
    setLiveTranscription(null);
    setLiveCompletedLines(0);
    setLiveVisibleChars(0);
    showToast(isZh ? "已取消" : "Cancelled");
  }

  async function startWebTranscription(params: {
    engine: WebAsrEngine;
    language: string;
    mode: "generate" | "align";
  }) {
    if (!currentTrack?.audioUrl) return;
    const targetTrackId = currentTrack.id;
    const targetAudioUrl = currentTrack.audioUrl;
    const targetAudioName = currentTrack.audioName || currentTrack.title;
    const targetDurationMs = durationMs;
    const snapshotExistingCues = params.mode === "align" ? [...activeCues] : [];

    // Immediately close modal and ensure subtitles are visible (matching App)
    setShowAiModal(false);
    setLyricsVisible(true);
    if (isEditing) {
      setIsEditing(false);
      setIsDirty(false);
    }

    // Abort any previous in-flight transcription
    liveAbortRef.current?.abort();
    const controller = new AbortController();
    liveAbortRef.current = controller;

    setLiveCompletedLines(0);
    setLiveVisibleChars(0);
    setLiveTranscription({
      trackId: targetTrackId,
      mode: params.mode,
      engine: params.engine,
      stage: "decoding",
      percent: 5,
      cues: []
    });

    try {
      const audioResp = await fetch(targetAudioUrl, { signal: controller.signal });
      if (!audioResp.ok) {
        throw new Error(isZh ? "无法读取当前音频文件" : "Failed to read audio");
      }
      const audioBlob = await audioResp.blob();

      const onProgress = (evt: {
        stage: "decoding" | "loading" | "transcribing";
        percent: number;
      }) => {
        setLiveTranscription((prev) =>
          prev && prev.trackId === targetTrackId
            ? {
                ...prev,
                stage: evt.stage,
                percent: Math.max(0, Math.min(100, evt.percent))
              }
            : prev
        );
      };

      const onSegments = (newCues: SubtitleCue[]) => {
        if (newCues.length === 0) return;
        setLiveTranscription((prev) =>
          prev && prev.trackId === targetTrackId
            ? {
                ...prev,
                stage: "transcribing",
                cues: [...prev.cues, ...newCues]
              }
            : prev
        );
      };

      let cues: SubtitleCue[] = [];
      if (params.engine === "tinyasr") {
        const res = await transcribeWithTinyAsr({
          audioBlob,
          language: params.language,
          signal: controller.signal,
          onProgress,
          onSegments
        });
        cues = res.cues;
      } else {
        const res = await transcribeWithWhisperBase({
          audioBlob,
          language: params.language,
          signal: controller.signal,
          onProgress,
          onSegments
        });
        cues = res.cues;
      }

      if (controller.signal.aborted) return;

      if (cues.length === 0) {
        throw new Error("Empty transcription");
      }

      let finalCues = cues;
      if (params.mode === "align" && snapshotExistingCues.length > 0) {
        const aligned = alignSubtitlesWithWhisper({
          existingCues: snapshotExistingCues,
          whisperCues: cues,
          audioDurationMs: targetDurationMs > 0 ? targetDurationMs : undefined
        });
        if (!aligned.isReliable) {
          throw new Error("Low alignment match ratio");
        }
        finalCues = aligned.cues;
      }

      // Commit ONLY after full success (original cues remain untouched on error/cancel)
      const generatedName = `${stripExt(targetAudioName)}.srt`;
      const generatedSubId = nextSubtitleTrackId();
      setPlaylist((prev) =>
        prev.map((track) => {
          if (track.id !== targetTrackId) return track;
          if (params.mode === "align") {
            const targetSubId =
              track.activeSubtitleTrackId ?? track.subtitleTracks[0]?.id ?? null;
            const nextSubs = targetSubId
              ? track.subtitleTracks.map((s) =>
                  s.id === targetSubId ? { ...s, cues: finalCues } : s
                )
              : track.subtitleTracks;
            return {
              ...track,
              cues: finalCues,
              subtitleTracks: nextSubs
            };
          }
          const newSub: WebSubtitleTrack = {
            id: generatedSubId,
            label: generatedName,
            fileName: generatedName,
            format: "srt",
            cues: finalCues
          };
          const existingIdx = track.subtitleTracks.findIndex(
            (s) => !s.isTranslation && s.fileName === generatedName
          );
          const merged = [...track.subtitleTracks];
          let activeId = generatedSubId;
          if (existingIdx >= 0) {
            activeId = merged[existingIdx].id;
            merged[existingIdx] = { ...newSub, id: activeId };
          } else {
            merged.push(newSub);
          }
          return {
            ...track,
            cues: finalCues,
            subtitleFormat: "srt",
            subtitleName: generatedName,
            subtitleTracks: merged,
            activeSubtitleTrackId: activeId
          };
        })
      );

      if (!allowAiAndExport) {
        consumeFreeTrial("ai");
      }

      setLiveTranscription(null);
      setLiveCompletedLines(0);
      setLiveVisibleChars(0);
      liveAbortRef.current = null;
      showToast(
        params.mode === "align"
          ? isZh
            ? "字幕校验已完成"
            : "Subtitle alignment complete"
          : isZh
          ? "字幕生成已完成"
          : "Subtitles generated"
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      // Roll back cleanly: clear live state so original subtitles reappear untouched
      setLiveTranscription(null);
      setLiveCompletedLines(0);
      setLiveVisibleChars(0);
      liveAbortRef.current = null;
      showToast(
        params.mode === "align"
          ? isZh
            ? "字幕校验失败"
            : "Subtitle alignment failed"
          : isZh
          ? "字幕生成失败"
          : "Subtitle generation failed"
      );
    }
  }

  const dismissTranslatePopover = useCallback((resumeIfPaused = true) => {
    setTranslateAnchor(null);
    lastTranslateKeyRef.current = "";
    suppressNextSeekRef.current = true;
    window.setTimeout(() => {
      suppressNextSeekRef.current = false;
    }, 220);

    const shouldResume = pausedByTranslateRef.current;
    pausedByTranslateRef.current = false;
    if (resumeIfPaused && shouldResume) {
      const audio = audioRef.current;
      if (audio && audio.paused && currentTrack?.audioUrl) {
        void audio.play();
      }
    }
  }, [currentTrack?.audioUrl]);

  const triggerTranslateFromSelection = useCallback(() => {
    if (isEditing || !lyricsVisible) return;
    const frameEl = playerFrameRef.current;
    const scrollEl = lyricsScrollRef.current;
    if (!frameEl || !scrollEl) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;

    const rawText = sel.toString();
    const cleanText = cleanSelectedText(rawText);
    if (!cleanText) return;

    const range = sel.getRangeAt(0);
    const containerNode = range.commonAncestorContainer;
    const containerEl =
      containerNode.nodeType === Node.ELEMENT_NODE
        ? (containerNode as HTMLElement)
        : containerNode.parentElement;
    if (!containerEl || !scrollEl.contains(containerEl)) return;

    const cueEl = containerEl.closest<HTMLElement>("[data-cue-id]");
    if (!cueEl || !scrollEl.contains(cueEl)) return;

    const cueId = cueEl.dataset.cueId ?? "";
    const dedupeKey = `${cueId}:${cleanText}`;
    if (dedupeKey === lastTranslateKeyRef.current && translateAnchor) return;
    lastTranslateKeyRef.current = dedupeKey;

    const matchedCue = activeCues.find((c) => c.id === cueId);
    const contextSentence = matchedCue?.text ?? cueEl.textContent ?? "";

    const frameRect = frameEl.getBoundingClientRect();
    let selRect = range.getBoundingClientRect();
    if (selRect.width === 0 && selRect.height === 0) {
      selRect = cueEl.getBoundingClientRect();
    }

    const audio = audioRef.current;
    if (audio && !audio.paused && !pausedByTranslateRef.current) {
      audio.pause();
      pausedByTranslateRef.current = true;
    }

    setTranslateAnchor({
      queryText: cleanText,
      contextSentence,
      left: selRect.left - frameRect.left,
      top: selRect.top - frameRect.top,
      width: Math.max(12, selRect.width),
      height: Math.max(18, selRect.height),
      frameWidth: frameRect.width,
      frameHeight: frameRect.height
    });
  }, [isEditing, lyricsVisible, activeCues, translateAnchor]);

  const scheduleTranslateSelection = useCallback(
    (delayMs: number) => {
      if (translateDebounceRef.current) {
        window.clearTimeout(translateDebounceRef.current);
      }
      translateDebounceRef.current = window.setTimeout(() => {
        translateDebounceRef.current = null;
        triggerTranslateFromSelection();
      }, delayMs);
    },
    [triggerTranslateFromSelection]
  );

  // Mobile/touch selection handles & keyboard selection debounce (mirrors App's SelectionTranslateDebouncer)
  useEffect(() => {
    if (isEditing || !lyricsVisible) return;
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        if (translateDebounceRef.current) {
          window.clearTimeout(translateDebounceRef.current);
          translateDebounceRef.current = null;
        }
        lastTranslateKeyRef.current = "";
        return;
      }
      const scrollEl = lyricsScrollRef.current;
      const anchorEl =
        sel.anchorNode?.nodeType === Node.ELEMENT_NODE
          ? (sel.anchorNode as HTMLElement)
          : sel.anchorNode?.parentElement;
      if (!scrollEl || !anchorEl || !scrollEl.contains(anchorEl)) return;
      scheduleTranslateSelection(650);
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, [isEditing, lyricsVisible, scheduleTranslateSelection]);

  // Dismiss translation popover when entering edit mode, hiding subtitles, or switching tracks
  useEffect(() => {
    if (isEditing || !lyricsVisible) {
      setTranslateAnchor(null);
      pausedByTranslateRef.current = false;
      lastTranslateKeyRef.current = "";
    }
  }, [isEditing, lyricsVisible, currentTrackIndex]);

  // Auto-scroll active or editing line into view
  useEffect(() => {
    const targetIdx = isEditing ? editingIndex : currentSentenceIndex;
    if (targetIdx < 0 || targetIdx >= activeCues.length) return;
    const cue = activeCues[targetIdx];
    const el = cue ? lineRefs.current[cue.id] : null;
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [currentSentenceIndex, editingIndex, isEditing, activeCues]);

  // Audio playback events + single-sentence loop + throttled position cache
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onTimeUpdate = () => {
      const nowMs = Math.round(audio.currentTime * 1000);
      setPositionMs(nowMs);

      const nowWall = Date.now();
      if (cacheHydrated && nowWall - lastSavedPosAtRef.current > 1000) {
        lastSavedPosAtRef.current = nowWall;
        persistSessionSnapshot(nowMs);
      }

      if (!audio.paused && !isEditing && loopEnabled && activeCues.length > 0 && !loopWaitingRef.current) {
        const targetIndex = activeCues.findIndex((c) => c.id === loopTargetId);
        const target =
          targetIndex >= 0
            ? activeCues[targetIndex]
            : currentSentenceIndex >= 0
            ? activeCues[currentSentenceIndex]
            : null;
        if (target && target.endMs > target.startMs && nowMs >= target.endMs - 45) {
          if (loopRemaining > 0) {
            const nextRem = loopRemaining - 1;
            setLoopRemaining(nextRem);
            if (loopIntervalSec > 0) {
              loopWaitingRef.current = true;
              audio.pause();
              audio.currentTime = target.startMs / 1000;
              setPositionMs(target.startMs);
              if (loopPauseTimerRef.current) window.clearTimeout(loopPauseTimerRef.current);
              loopPauseTimerRef.current = window.setTimeout(() => {
                loopWaitingRef.current = false;
                void audio.play();
              }, loopIntervalSec * 1000);
            } else {
              audio.currentTime = target.startMs / 1000;
              setPositionMs(target.startMs);
            }
          } else {
            const resolvedIdx = targetIndex >= 0 ? targetIndex : currentSentenceIndex;
            const nextCue =
              resolvedIdx >= 0 && resolvedIdx + 1 < activeCues.length
                ? activeCues[resolvedIdx + 1]
                : null;
            if (nextCue && loopKeepAcrossSentences) {
              setLoopTargetId(nextCue.id);
              setLoopRemaining(loopCount);
            } else {
              setLoopEnabled(false);
              setLoopRemaining(0);
              setLoopTargetId("");
            }
          }
        }
      }
    };

    const onLoadedMetadata = () => {
      const dur = Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : 0;
      setDurationMs(dur);
      audio.playbackRate = rate;
      if (pendingRestoreSeekRef.current != null) {
        const restoreMs = Math.min(pendingRestoreSeekRef.current, Math.max(0, dur - 100));
        pendingRestoreSeekRef.current = null;
        if (restoreMs > 0) {
          audio.currentTime = restoreMs / 1000;
          setPositionMs(restoreMs);
        }
      }
      if (currentTrackIndex >= 0) {
        setPlaylist((prev) =>
          prev.map((tr, idx) => {
            if (idx !== currentTrackIndex) return tr;
            const nextSubtitleTracks = tr.subtitleTracks.map((sub) => ({
              ...sub,
              cues: normalizeCuesEndTimes(sub.cues, sub.format, dur)
            }));
            const activeSub =
              nextSubtitleTracks.find((s) => s.id === tr.activeSubtitleTrackId) ??
              nextSubtitleTracks[0] ??
              null;
            return {
              ...tr,
              subtitleTracks: nextSubtitleTracks,
              cues: activeSub ? activeSub.cues : normalizeCuesEndTimes(tr.cues, tr.subtitleFormat, dur)
            };
          })
        );
      }
    };

    const onPlay = () => setIsPlaying(true);
    const onPause = () => {
      setIsPlaying(false);
      if (cacheHydrated) {
        persistSessionSnapshot(Math.round(audio.currentTime * 1000));
      }
    };
    const onEnded = () => {
      setIsPlaying(false);
      if (isEditing || playlist.length === 0) return;
      if (playMode === "singleLoop") {
        audio.currentTime = 0;
        void audio.play();
      } else if (playMode === "shuffle" && playlist.length > 1) {
        let next = currentTrackIndex;
        while (next === currentTrackIndex) {
          next = Math.floor(Math.random() * playlist.length);
        }
        selectTrack(next, true);
      } else if (currentTrackIndex < playlist.length - 1) {
        selectTrack(currentTrackIndex + 1, true);
      }
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);
    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
    };
  }, [
    cacheHydrated,
    isEditing,
    loopEnabled,
    loopRemaining,
    loopTargetId,
    loopIntervalSec,
    loopKeepAcrossSentences,
    activeCues,
    currentSentenceIndex,
    currentTrackIndex,
    playlist.length,
    playMode,
    rate
  ]);

  // Keyboard shortcuts matching App
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditing && e.ctrlKey && e.key === "Enter") {
        e.preventDefault();
        if (isTimedRangeFormat) {
          stampSrtEndAndNext();
        } else {
          stampLrcAndNext();
        }
        return;
      }
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        seekPreviousSentence();
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        seekNextSentence();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  async function importFileList(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const audioFiles = files.filter((f) => AUDIO_EXT_RE.test(f.name) || f.type.startsWith("audio/"));
    const subFiles: File[] = [];
    for (const f of files) {
      if (AUDIO_EXT_RE.test(f.name) || f.type.startsWith("audio/")) continue;
      if (SUB_EXT_RE.test(f.name) || /\.(lrc|srt|vtt)\.txt$/i.test(f.name)) {
        subFiles.push(f);
        continue;
      }
      if (/\.txt$/i.test(f.name) || !f.name.includes(".")) {
        try {
          const sample = await f.text();
          const detected = detectSubtitleFormat(f.name, sample);
          const parsed = parseSubtitles(sample, detected, f.name, durationMs);
          if (parsed.cues.length > 0) {
            subFiles.push(f);
          }
        } catch {
          // ignore non-text files
        }
      }
    }

    if (audioFiles.length === 0 && subFiles.length === 0) {
      showToast(
        isZh
          ? "未识别到支持的音频或字幕文件（支持 MP3/WAV/M4A 与 LRC/SRT/VTT）"
          : "No supported audio or subtitle files found (MP3/WAV/M4A, LRC/SRT/VTT)"
      );
      return;
    }

    const subMap = new Map<string, File[]>();
    for (const sf of subFiles) {
      const key = stripExt(sf.name).toLowerCase();
      const bucket = subMap.get(key) ?? [];
      bucket.push(sf);
      subMap.set(key, bucket);
    }

    // Subtitle-only import -> append/update subtitle tracks on current track
    if (audioFiles.length === 0 && subFiles.length > 0) {
      const parsedSubs: WebSubtitleTrack[] = [];
      for (const subFile of subFiles) {
        const text = await subFile.text();
        const fmt = detectSubtitleFormat(subFile.name, text);
        const parsed = parseSubtitles(text, fmt, subFile.name, durationMs);
        parsedSubs.push({
          id: nextSubtitleTrackId(),
          label: buildSubtitleLabel(subFile.name, parsed.format),
          fileName: subFile.name,
          format: parsed.format,
          cues: parsed.cues
        });
      }
      const lastImported = parsedSubs[parsedSubs.length - 1];

      if (currentTrackIndex >= 0 && currentTrack) {
        setPlaylist((prev) =>
          prev.map((tr, idx) => {
            if (idx !== currentTrackIndex) return tr;
            const merged = [...tr.subtitleTracks];
            let activeId = lastImported.id;
            for (const nextSub of parsedSubs) {
              const existingIdx = merged.findIndex(
                (s) =>
                  !s.isTranslation &&
                  s.fileName &&
                  nextSub.fileName &&
                  s.fileName.toLowerCase() === nextSub.fileName.toLowerCase()
              );
              if (existingIdx >= 0) {
                const keptId = merged[existingIdx].id;
                merged[existingIdx] = { ...nextSub, id: keptId };
                if (nextSub.id === lastImported.id) activeId = keptId;
              } else {
                merged.push(nextSub);
              }
            }
            const activeSub = merged.find((s) => s.id === activeId) ?? lastImported;
            return {
              ...tr,
              subtitleName: activeSub.fileName,
              subtitleFormat: activeSub.format,
              cues: activeSub.cues,
              subtitleTracks: merged,
              activeSubtitleTrackId: activeSub.id
            };
          })
        );
        if (isEditing) {
          setDraftCues(lastImported.cues);
          setEditingIndex(0);
          setIsDirty(false);
        }
        showToast(
          parsedSubs.length > 1
            ? isZh
              ? `已添加 ${parsedSubs.length} 份字幕，当前显示：${lastImported.label}`
              : `Added ${parsedSubs.length} subtitle tracks, showing ${lastImported.label}`
            : isZh
            ? `已加载字幕：${lastImported.label}（${lastImported.cues.length} 句）`
            : `Loaded subtitles: ${lastImported.label} (${lastImported.cues.length} lines)`
        );
      } else {
        const track: WebTrack = {
          id: nextTrackId(),
          title: stripExt(lastImported.fileName ?? "subtitles"),
          audioName: "",
          audioUrl: "",
          hasAudioBlob: false,
          subtitleName: lastImported.fileName,
          subtitleFormat: lastImported.format,
          cues: lastImported.cues,
          subtitleTracks: parsedSubs,
          activeSubtitleTrackId: lastImported.id
        };
        setPlaylist((prev) => {
          const next = [...prev, track];
          setCurrentTrackIndex(next.length - 1);
          return next;
        });
        showToast(
          isZh
            ? `已导入字幕：${lastImported.label}，可继续点右上角 + 添加音频`
            : `Loaded ${lastImported.label}. Tap + at top-right to add audio.`
        );
      }
      return;
    }

    // Audio files (single, multi, or folder) -> cache binary Blob in IndexedDB + pair matching .lrc/.srt/.vtt
    if (audioFiles.length > 0) {
      audioFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      const newTracks: WebTrack[] = [];

      for (const af of audioFiles) {
        const id = nextTrackId();
        await putAudioBlob(id, af);
        const key = stripExt(af.name).toLowerCase();
        const exactMatches = subMap.get(key) ?? [];
        const prefixMatches = subFiles.filter((sf) => {
          const base = stripExt(sf.name).toLowerCase();
          return base !== key && base.startsWith(`${key}.`);
        });
        const matchedSubs =
          exactMatches.length > 0 || prefixMatches.length > 0
            ? [...exactMatches, ...prefixMatches]
            : audioFiles.length === 1 && subFiles.length > 0
            ? subFiles
            : [];

        const pairedTracks: WebSubtitleTrack[] = [];
        for (const sf of matchedSubs) {
          const text = await sf.text();
          const detected = detectSubtitleFormat(sf.name, text);
          const parsed = parseSubtitles(text, detected, sf.name, 0);
          pairedTracks.push({
            id: nextSubtitleTrackId(),
            label: buildSubtitleLabel(sf.name, parsed.format),
            fileName: sf.name,
            format: parsed.format,
            cues: parsed.cues
          });
        }
        const firstSub = pairedTracks[0] ?? null;
        newTracks.push({
          id,
          title: stripExt(af.name),
          audioName: af.name,
          audioUrl: URL.createObjectURL(af),
          hasAudioBlob: true,
          subtitleName: firstSub?.fileName ?? null,
          subtitleFormat: firstSub?.format ?? "lrc",
          cues: firstSub?.cues ?? [],
          subtitleTracks: pairedTracks,
          activeSubtitleTrackId: firstSub?.id ?? null
        });
      }

      const startIndex = playlist.length;
      setPlaylist((prev) => [...prev, ...newTracks]);
      if (currentTrackIndex < 0) {
        setCurrentTrackIndex(0);
        setPositionMs(0);
      } else if (newTracks.length === 1) {
        setCurrentTrackIndex(startIndex);
        setPositionMs(0);
      }
      setIsEditing(false);
      setIsDirty(false);
      showToast(
        isZh
          ? `已添加 ${newTracks.length} 个音频${
              newTracks.some((tr) => tr.cues.length > 0) ? "并自动匹配字幕" : ""
            }`
          : `Added ${newTracks.length} audio file(s)`
      );
    }
  }

  function clearPlaylistAndCache() {
    for (const tr of playlist) {
      if (tr.audioUrl) URL.revokeObjectURL(tr.audioUrl);
    }
    setPlaylist([]);
    setCurrentTrackIndex(-1);
    setPositionMs(0);
    setDurationMs(0);
    setIsPlaying(false);
    setIsEditing(false);
    setIsDirty(false);
    setShowPlaylistDrawer(false);
    void pruneAudioBlobs(new Set());
    showToast(isZh ? "已清空播放列表与缓存" : "Cleared playlist and cache");
  }

  function selectTrack(index: number, autoPlay = false) {
    if (index < 0 || index >= playlist.length) return;
    pendingRestoreSeekRef.current = null;
    setCurrentTrackIndex(index);
    setPositionMs(0);
    setLoopEnabled(false);
    setLoopRemaining(0);
    setIsEditing(false);
    setIsDirty(false);
    setShowPlaylistDrawer(false);
    if (autoPlay) {
      window.setTimeout(() => {
        if (audioRef.current && playlist[index]?.audioUrl) {
          void audioRef.current.play();
        }
      }, 60);
    }
  }

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio || !currentTrack?.audioUrl) return;
    if (loopWaitingRef.current) {
      cancelPendingLoopWait();
      if (loopEnabled && activeCues.length > 0) {
        const target = activeCues.find((c) => c.id === loopTargetId) ?? currentSentence;
        if (target) {
          audio.currentTime = target.startMs / 1000;
          setPositionMs(target.startMs);
        }
      }
      return;
    }
    if (audio.paused) {
      if (loopEnabled && activeCues.length > 0) {
        const target = activeCues.find((c) => c.id === loopTargetId) ?? currentSentence;
        if (
          target &&
          target.endMs > target.startMs &&
          Math.round(audio.currentTime * 1000) >= target.endMs - 60
        ) {
          audio.currentTime = target.startMs / 1000;
          setPositionMs(target.startMs);
        }
      }
      void audio.play();
    } else {
      cancelPendingLoopWait();
      audio.pause();
    }
  }

  function seekToMs(ms: number) {
    const safe = Math.max(0, ms);
    setPositionMs(safe);
    if (audioRef.current && currentTrack?.audioUrl) {
      audioRef.current.currentTime = safe / 1000;
    }
  }

  function seekToSentence(index: number) {
    if (index < 0 || index >= activeCues.length) return;
    const cue = activeCues[index];
    if (isEditing) {
      setEditingIndex(index);
    }
    if (loopEnabled) {
      setLoopTargetId(cue.id);
      setLoopRemaining(loopCount);
    }
    seekToMs(cue.startMs);
  }

  function seekPreviousSentence() {
    if (activeCues.length === 0) return;
    const base = isEditing ? editingIndex : currentSentenceIndex;
    const next = Math.max(0, base <= 0 ? 0 : base - 1);
    seekToSentence(next);
  }

  function seekNextSentence() {
    if (activeCues.length === 0) return;
    const base = isEditing ? editingIndex : currentSentenceIndex;
    const next = Math.min(activeCues.length - 1, base + 1);
    seekToSentence(next);
  }

  function cancelPendingLoopWait() {
    if (loopPauseTimerRef.current) {
      window.clearTimeout(loopPauseTimerRef.current);
      loopPauseTimerRef.current = null;
    }
    loopWaitingRef.current = false;
  }

  function advanceSentenceLoop() {
    if (activeCues.length === 0) return;
    cancelPendingLoopWait();
    const target = currentSentence ?? activeCues[0];
    if (!loopEnabled) {
      if (!target) return;
      setLoopEnabled(true);
      setLoopCount(1);
      setLoopRemaining(1);
      setLoopTargetId(target.id);
      return;
    }
    if (loopCount < 5) {
      const nextCount = loopCount + 1;
      setLoopCount(nextCount);
      setLoopRemaining(nextCount);
      if (target) setLoopTargetId(target.id);
      return;
    }
    setLoopEnabled(false);
    setLoopCount(1);
    setLoopRemaining(0);
  }

  function openLoopSettingsDialog() {
    setLoopDraftCount(String(loopCount));
    setLoopDraftInterval(String(loopIntervalSec));
    setLoopDraftKeep(loopKeepAcrossSentences);
    setShowLoopDialog(true);
  }

  function handleLoopPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    longPressTriggeredRef.current = false;
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      openLoopSettingsDialog();
    }, 450);
  }

  function clearLoopLongPressTimer() {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }

  function handleLoopClick() {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    advanceSentenceLoop();
  }

  function cyclePlayMode() {
    setPlayMode((prev) =>
      prev === "sequential" ? "shuffle" : prev === "shuffle" ? "singleLoop" : "sequential"
    );
  }

  function cycleSubtitleTrack() {
    if (currentTrackIndex < 0 || !currentTrack || currentTrack.subtitleTracks.length < 2) return;
    const list = currentTrack.subtitleTracks;
    const curIdx = activeSubtitleTrack
      ? list.findIndex((s) => s.id === activeSubtitleTrack.id)
      : 0;
    const nextSub = list[(curIdx + 1) % list.length];
    setPlaylist((prev) =>
      prev.map((tr, idx) =>
        idx === currentTrackIndex
          ? {
              ...tr,
              subtitleName: nextSub.fileName,
              subtitleFormat: nextSub.format,
              cues: nextSub.cues,
              activeSubtitleTrackId: nextSub.id
            }
          : tr
      )
    );
    showToast(
      isZh ? `已切换字幕：${nextSub.label}` : `Switched subtitle: ${nextSub.label}`
    );
  }

  // Export LRC / SRT / VTT / Plain Text (.txt)
  function downloadExport(kind: "lrc" | "srt" | "vtt" | "txt", cuesSource?: SubtitleCue[]) {
    const list = cuesSource ?? activeCues;
    if (list.length === 0) return;
    if (!allowAiAndExport && exportTrialRemaining <= 0) {
      setShowDownloadSheet(false);
      setProUpgradeFeature("export");
      return;
    }
    const content = kind === "txt" ? serializePlainText(list) : serializeSubtitles(list, kind);
    const base = stripExt(
      activeSubtitleTrack?.fileName || currentTrack?.subtitleName || currentTrack?.title || "echoline"
    );
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${base}.${kind}`;
    a.click();
    URL.revokeObjectURL(url);
    setShowDownloadSheet(false);
    if (!allowAiAndExport) {
      const left = Math.max(0, exportTrialRemaining - 1);
      consumeFreeTrial("export");
      showToast(
        isZh
          ? `已下载 ${base}.${kind}（免费试用剩余 ${left} 次）`
          : `Downloaded ${base}.${kind} (${left} free trial exports left)`
      );
    } else {
      showToast(isZh ? `已下载 ${base}.${kind}` : `Downloaded ${base}.${kind}`);
    }
  }

  // === Subtitle Edit Mode (Matching App) ===
  function enterEditMode() {
    if (!currentTrack || activeCues.length === 0) return;
    setDraftCues(activeCues.map((c) => ({ ...c })));
    setEditingIndex(currentSentenceIndex >= 0 ? currentSentenceIndex : 0);
    setIsDirty(false);
    setIsEditing(true);
    setLyricsVisible(true);
  }

  function requestCancelEdit() {
    if (!isDirty) {
      setIsEditing(false);
      return;
    }
    setShowDiscardDialog(true);
  }

  function discardEdit() {
    setShowDiscardDialog(false);
    setIsEditing(false);
    setIsDirty(false);
  }

  function requestFinishEdit() {
    if (!isDirty) {
      setIsEditing(false);
      return;
    }
    setShowSaveDialog(true);
  }

  function commitEdit(alsoDownload: boolean) {
    if (currentTrackIndex < 0 || !currentTrack) return;
    const normalized = normalizeCuesEndTimes(draftCues, activeFormat, durationMs);
    setPlaylist((prev) =>
      prev.map((tr, idx) => {
        if (idx !== currentTrackIndex) return tr;
        const targetSubId = tr.activeSubtitleTrackId ?? tr.subtitleTracks[0]?.id ?? null;
        const nextSubtitleTracks =
          targetSubId && tr.subtitleTracks.length > 0
            ? tr.subtitleTracks.map((sub) =>
                sub.id === targetSubId ? { ...sub, cues: normalized } : sub
              )
            : tr.subtitleTracks;
        return {
          ...tr,
          cues: normalized,
          subtitleTracks: nextSubtitleTracks
        };
      })
    );
    setIsDirty(false);
    setIsEditing(false);
    setShowSaveDialog(false);
    if (alsoDownload) {
      downloadExport(activeFormat, normalized);
    } else {
      showToast(isZh ? "字幕已保存并缓存" : "Subtitles saved & cached");
    }
  }

  function updateDraftLineText(index: number, text: string) {
    setDraftCues((prev) => prev.map((c, i) => (i === index ? { ...c, text } : c)));
    setIsDirty(true);
  }

  function updateDraftLineTimestamp(index: number, field: "startMs" | "endMs", raw: string) {
    const parsed = parseFlexibleTimestamp(raw);
    if (parsed == null) return;
    setDraftCues((prev) =>
      prev.map((c, i) => {
        if (i !== index) return c;
        if (field === "startMs") {
          return { ...c, startMs: parsed, endMs: Math.max(c.endMs, parsed + 300) };
        }
        return { ...c, endMs: Math.max(c.startMs + 200, parsed) };
      })
    );
    setIsDirty(true);
  }

  function stampLrcAndNext() {
    if (editingIndex < 0 || editingIndex >= draftCues.length) return;
    const now = Math.max(0, Math.round(positionMs));
    setDraftCues((prev) => {
      const updated = prev.map((c, i) =>
        i === editingIndex ? { ...c, startMs: now, endMs: Math.max(c.endMs, now + 500) } : c
      );
      return normalizeCuesEndTimes(updated, "lrc", durationMs);
    });
    setIsDirty(true);
    if (editingIndex < draftCues.length - 1) {
      setEditingIndex(editingIndex + 1);
    }
  }

  function stampSrtStart() {
    if (editingIndex < 0 || editingIndex >= draftCues.length) return;
    const now = Math.max(0, Math.round(positionMs));
    setDraftCues((prev) =>
      prev.map((c, i) =>
        i === editingIndex ? { ...c, startMs: now, endMs: Math.max(c.endMs, now + 500) } : c
      )
    );
    setIsDirty(true);
  }

  function stampSrtEndAndNext() {
    if (editingIndex < 0 || editingIndex >= draftCues.length) return;
    const now = Math.max(0, Math.round(positionMs));
    setDraftCues((prev) =>
      prev.map((c, i) =>
        i === editingIndex ? { ...c, endMs: Math.max(c.startMs + 200, now) } : c
      )
    );
    setIsDirty(true);
    if (editingIndex < draftCues.length - 1) {
      setEditingIndex(editingIndex + 1);
    }
  }

  function addDraftLineAfter() {
    const idx = editingIndex >= 0 ? editingIndex : draftCues.length - 1;
    const refCue = idx >= 0 ? draftCues[idx] : null;
    const startMs = refCue ? refCue.startMs + 1000 : Math.round(positionMs);
    const created: SubtitleCue = {
      id: createCueId(),
      startMs,
      endMs: startMs + 2000,
      text: ""
    };
    setDraftCues((prev) => {
      const next = [...prev];
      next.splice(idx + 1, 0, created);
      return normalizeCuesEndTimes(next, activeFormat, durationMs);
    });
    setEditingIndex(idx + 1);
    setIsDirty(true);
  }

  function deleteDraftLine() {
    if (editingIndex < 0 || editingIndex >= draftCues.length) return;
    setDraftCues((prev) => prev.filter((_, i) => i !== editingIndex));
    setEditingIndex((prev) => Math.max(0, Math.min(prev, draftCues.length - 2)));
    setIsDirty(true);
  }

  function shiftDraftAll(deltaMs: number) {
    setDraftCues((prev) => shiftCues(prev, deltaMs));
    setIsDirty(true);
  }

  const remainingMs = Math.max(0, durationMs - positionMs);

  const webAppJsonLd = useMemo(
    () => ({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebApplication",
          name: isZh ? "EchoLine Web LRC / SRT 字幕播放器" : "EchoLine Web LRC & SRT Audio Player",
          url: isZh
            ? "https://echoline.ming27.com/web-player"
            : "https://echoline.ming27.com/en/web-player",
          applicationCategory: "MultimediaApplication",
          operatingSystem: "Any (Web Browser)",
          browserRequirements: "Requires modern web browser with HTML5 Audio & IndexedDB",
          offers: {
            "@type": "Offer",
            price: "0",
            priceCurrency: "USD"
          },
          featureList: isZh
            ? [
                "本地音频与 LRC / SRT 字幕同步播放",
                "单句 1-5 次叠加循环与自定义间隔",
                "手动编辑字幕文字与时间戳校准",
                "一键导出 LRC、SRT 与纯文本 TXT",
                "IndexedDB 本地自动缓存断点续播"
              ]
            : [
                "Local audio playback synced with LRC and SRT subtitles",
                "1-5x sentence loop with customizable count and interval",
                "Manual subtitle text and timestamp editing",
                "Export to LRC, SRT, and plain text TXT",
                "Browser IndexedDB local auto-caching"
              ]
        },
        {
          "@type": "FAQPage",
          mainEntity: isZh
            ? [
                {
                  "@type": "Question",
                  name: "如何免费在线同步播放 MP3 音频与 LRC 或 SRT 字幕？",
                  acceptedAnswer: {
                    "@type": "Answer",
                    text: "打开 EchoLine Web 播放器，点击右上角 + 添加本地音频和同名 .lrc / .srt 字幕文件（或直接拖入整个文件夹），无需上传服务器即可逐句高亮同步播放。"
                  }
                },
                {
                  "@type": "Question",
                  name: "网页版支持手动修改字幕时间和文字并下载吗？",
                  acceptedAnswer: {
                    "@type": "Answer",
                    text: "支持。点击字幕区下方的编辑按钮即可进入编辑模式，支持行内修改文案、多行 SRT 编辑以及按当前播放时刻校准时间戳，完成后点击右上角下载按钮即可导出 LRC、SRT 或纯文本。"
                  }
                }
              ]
            : [
                {
                  "@type": "Question",
                  name: "How do I play an MP3 file with SRT or LRC subtitles in a browser?",
                  acceptedAnswer: {
                    "@type": "Answer",
                    text: "Open EchoLine Web Player, click + to add your local audio and matching .lrc or .srt file (or drop a whole folder). Files stay 100% local in your browser with instant sentence-synced playback."
                  }
                },
                {
                  "@type": "Question",
                  name: "Can I edit subtitle timing and export as LRC, SRT, or plain text?",
                  acceptedAnswer: {
                    "@type": "Answer",
                    text: "Yes. Tap the Edit button below the subtitles to edit text and stamp timestamps while listening, then click Download at top-right to export as .lrc, .srt, or plain .txt."
                  }
                }
              ]
        }
      ]
    }),
    [isZh]
  );

  return (
    <div
      className={`appWebRoot ${proOnly ? "proOnlyRoot" : ""} ${draggingOver ? "isDragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDraggingOver(true);
      }}
      onDragLeave={() => setDraggingOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingOver(false);
        if (e.dataTransfer.files?.length) {
          void importFileList(e.dataTransfer.files);
        }
      }}
    >
      {!proOnly && !skipDefaultJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(webAppJsonLd) }}
        />
      )}
      {/* === Homepage-Identical Site Navigation Header === */}
      {!proOnly && (
        <nav className="homeNav" aria-label="EchoLine Navigation">
        <a href="/" className="homeBrand">
          <img
            src="/assets/app-icon.png"
            alt={isZh ? "EchoLine 回声笺 Logo" : "EchoLine Logo"}
          />
          <span>{isZh ? "EchoLine 回声笺" : "EchoLine"}</span>
        </a>
        <div className="homeNavRight">
          <div className={`homeNavLinks ${mobileMenuOpen ? "open" : ""}`}>
            <a href="/#features" onClick={() => setMobileMenuOpen(false)}>
              {isZh ? "功能特性" : "Features"}
            </a>
            <a href="/#articles" onClick={() => setMobileMenuOpen(false)}>
              {isZh ? "精选专栏" : "Articles"}
            </a>
            <a href="/#faq" onClick={() => setMobileMenuOpen(false)}>
              {isZh ? "常见问题" : "FAQ"}
            </a>
            <a
              href={`/user_term?lang=${lang}`}
              onClick={() => setMobileMenuOpen(false)}
            >
              {isZh ? "用户协议" : "Terms"}
            </a>
            <a
              href={`/privacy?lang=${lang}`}
              onClick={() => setMobileMenuOpen(false)}
            >
              {isZh ? "隐私政策" : "Privacy"}
            </a>
          </div>
          <div className="homeNavActions">
            <button type="button" className="homeLangBtn" onClick={toggleLang}>
              {isZh ? "English" : "中文版"}
            </button>
            <button
              type="button"
              className="homeMenuBtn"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={isZh ? "展开或收起菜单" : "Toggle menu"}
              aria-expanded={mobileMenuOpen}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <line x1="4" y1="7" x2="20" y2="7" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <line x1="4" y1="17" x2="20" y2="17" />
              </svg>
            </button>
          </div>
        </div>
      </nav>
      )}

      {/* Hidden inputs (Audio + Subtitles, Folder, Subtitle-only) — omit accept so iOS/Android don't grey out .lrc/.srt/.vtt */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.target.files) void importFileList(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.target.files) void importFileList(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={subtitleOnlyInputRef}
        type="file"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.target.files) void importFileList(e.target.files);
          e.target.value = "";
        }}
      />

      <audio ref={audioRef} src={currentTrack?.audioUrl || undefined} preload="metadata" />

      {/* === Homepage-Style Hero Header === */}
      <header className={proOnly ? "webHero proOnlyHero" : "webHero"}>
        {!proOnly && (
          <>
            <div className="webHeroTag">
              <span>
                {heroTag ??
                  (isZh
                    ? "✨ 免安装 · 浏览器本地运行 · 音频字幕自动缓存"
                    : "✨ Zero Install · 100% Local in Browser · Auto-Cached")}
              </span>
            </div>
            <h1 className="webHeroTitle">
              {heroTitle ??
                (isZh ? "EchoLine Web LRC / SRT 播放器" : "EchoLine Web LRC / SRT Player")}
            </h1>
            <p className="webHeroLead">
              {heroLead ??
                (isZh
                  ? "无需上传服务器，在浏览器直接加载本地音频与 LRC / SRT 字幕。支持逐句同步精听、单句循环复读与手动时间轴微调。"
                  : "Play local audio with synced LRC & SRT subtitles directly in your browser. Loop sentences and fine-tune text & timestamps locally.")}
            </p>
          </>
        )}

        {/* === Elevated Glowing Player Showcase (1:1 EchoLine App Player inside) === */}
        <div className="webPlayerShowcase" aria-label="EchoLine Web Player">
          <div className="appPlayerFrame" ref={playerFrameRef}>
          {/* 1. Player Header (exact App layout) */}
          <header className="appPlayerHeader">
            <div className="appHeaderLeft">
              {isEditing ? (
                <button
                  type="button"
                  className="appIconBtn"
                  onClick={requestCancelEdit}
                  title={isZh ? "返回并放弃修改" : "Back"}
                  aria-label={isZh ? "返回" : "Back"}
                >
                  <ArrowLeft size={22} />
                </button>
              ) : (
                playlist.length > 0 && (
                  <button
                    type="button"
                    className="appIconBtn"
                    onClick={() => setShowPlaylistDrawer(true)}
                    title={isZh ? "播放列表" : "Playlist"}
                    aria-label={isZh ? "播放列表" : "Playlist"}
                  >
                    <ListMusic size={20} />
                  </button>
                )
              )}
            </div>

            <div className="appHeaderTitle">
              <h2>{currentTrack ? currentTrack.title : "EchoLine"}</h2>
            </div>

            <div className="appHeaderRight">
              {!isEditing ? (
                <>
                  {/* Top-right '+' button (Add Audio/Subtitles or Folder) */}
                  <button
                    type="button"
                    className="appIconBtn appAddBtn"
                    onClick={() => setShowImportSheet(true)}
                    title={isZh ? "添加音频、字幕或文件夹" : "Add audio, subtitles or folder"}
                    aria-label={isZh ? "添加音频或文件夹" : "Add audio or folder"}
                  >
                    <Plus size={25} />
                  </button>
                  {/* Offline Whisper Base AI subtitle generation / text alignment button */}
                  {currentTrack?.audioUrl && (
                    <div className="appAiMenuWrap" ref={aiMenuRef}>
                      <button
                        type="button"
                        className="appIconBtn appAiBtn"
                        onClick={() => {
                          if (activeCues.length > 0) {
                            setShowAiMenu((v) => !v);
                          } else {
                            if (!guardAiWhisperOpen()) return;
                            setAiModalMode("generate");
                            setShowAiModal(true);
                          }
                        }}
                        title={
                          allowAiAndExport
                            ? isZh
                              ? "AI 离线生成字幕（Whisper Base）"
                              : "Offline AI Subtitles (Whisper Base)"
                            : isZh
                            ? `AI 离线字幕（免费试用剩余 ${aiTrialRemaining}/${FREE_AI_TRIAL_LIMIT} 次，单次 ≤ 3 分钟）`
                            : `Offline AI Subtitles (${aiTrialRemaining}/${FREE_AI_TRIAL_LIMIT} free trials left, ≤ 3 min)`
                        }
                        aria-label={isZh ? "AI 生成字幕" : "AI Generate Subtitles"}
                        aria-expanded={activeCues.length > 0 ? showAiMenu : undefined}
                      >
                        <Sparkles size={20} />
                      </button>
                      {activeCues.length > 0 && showAiMenu && (
                        <div className="appAiSubmenu" role="menu">
                          <button
                            type="button"
                            className="appAiSubmenuItem"
                            role="menuitem"
                            onClick={() => {
                              setShowAiMenu(false);
                              if (!guardAiWhisperOpen()) return;
                              setAiModalMode("generate");
                              setShowAiModal(true);
                            }}
                          >
                            <Sparkles size={16} className="appAiSubmenuIcon" />
                            <span>
                              <strong>{isZh ? "重新生成字幕" : "Regenerate Subtitles"}</strong>
                              <small>
                                {isZh
                                  ? "用本地 AI 从头重新识别语音"
                                  : "Re-transcribe audio from scratch"}
                              </small>
                            </span>
                          </button>
                          <div className="appAiSubmenuDivider" />
                          <button
                            type="button"
                            className="appAiSubmenuItem"
                            role="menuitem"
                            onClick={() => {
                              setShowAiMenu(false);
                              if (!guardAiWhisperOpen()) return;
                              setAiModalMode("align");
                              setShowAiModal(true);
                            }}
                          >
                            <FileCheck2 size={16} className="appAiSubmenuIcon" />
                            <span>
                              <strong>{isZh ? "文本校验对齐" : "Align Subtitle Text"}</strong>
                              <small>
                                {isZh
                                  ? "保留原文，校准时间轴"
                                  : "Keep text, calibrate timestamps"}
                              </small>
                            </span>
                          </button>
                          <div className="appAiSubmenuDivider" />
                          <button
                            type="button"
                            className="appAiSubmenuItem"
                            role="menuitem"
                            onClick={() => {
                              setShowAiMenu(false);
                              if (!guardFullTranslateOpen()) return;
                              setShowFullTranslateModal(true);
                            }}
                          >
                            <Languages size={16} className="appAiSubmenuIcon" />
                            <span>
                              <strong>{isZh ? "翻译整个字幕" : "Translate Full Subtitles"}</strong>
                              <small>
                                {isZh
                                  ? "生成译文或双语字幕"
                                  : "Generate translated or bilingual display"}
                              </small>
                            </span>
                          </button>
                          {activeSubtitleTrack?.isTranslation &&
                            originalSubtitleTrack &&
                            originalSubtitleTrack.id !== activeSubtitleTrack.id &&
                            currentTrack && (
                              <>
                                <div className="appAiSubmenuDivider" />
                                <button
                                  type="button"
                                  className="appAiSubmenuItem"
                                  role="menuitem"
                                  onClick={() => {
                                    setShowAiMenu(false);
                                    setPlaylist((prev) =>
                                      prev.map((tr, idx) =>
                                        idx === currentTrackIndex
                                          ? {
                                              ...tr,
                                              subtitleName: originalSubtitleTrack.fileName,
                                              subtitleFormat: originalSubtitleTrack.format,
                                              cues: originalSubtitleTrack.cues,
                                              activeSubtitleTrackId: originalSubtitleTrack.id
                                            }
                                          : tr
                                      )
                                    );
                                    showToast(
                                      isZh ? "已恢复原字幕显示" : "Restored original subtitles"
                                    );
                                  }}
                                >
                                  <RotateCcw size={16} className="appAiSubmenuIcon" />
                                  <span>
                                    <strong>{isZh ? "恢复原字幕" : "Restore Original"}</strong>
                                    <small>
                                      {isZh
                                        ? "切换回未翻译的原生字幕"
                                        : "Switch back to native subtitles"}
                                    </small>
                                  </span>
                                </button>
                              </>
                            )}
                        </div>
                      )}
                    </div>
                  )}
                  {/* Download button right after AI whenever subtitles exist (LRC / SRT / Plain Text) */}
                  {activeCues.length > 0 && (
                    <button
                      type="button"
                      className="appIconBtn appDownloadBtn"
                      onClick={() => {
                        if (!allowAiAndExport && exportTrialRemaining <= 0) {
                          setProUpgradeFeature("export");
                          return;
                        }
                        setShowDownloadSheet(true);
                      }}
                      title={
                        allowAiAndExport
                          ? isZh
                            ? "下载字幕（LRC / SRT / VTT / 文本）"
                            : "Download subtitles (LRC / SRT / VTT / Text)"
                          : isZh
                          ? `下载字幕（免费试用剩余 ${exportTrialRemaining}/${FREE_EXPORT_TRIAL_LIMIT} 次）`
                          : `Download subtitles (${exportTrialRemaining}/${FREE_EXPORT_TRIAL_LIMIT} free trials left)`
                      }
                      aria-label={isZh ? "下载字幕" : "Download subtitles"}
                    >
                      <Download size={21} />
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="appIconBtn"
                    onClick={addDraftLineAfter}
                    title={isZh ? "在下方新增一行" : "Add a line below"}
                    aria-label={isZh ? "在下方新增一行" : "Add a line below"}
                  >
                    <Plus size={21} />
                  </button>
                  <button
                    type="button"
                    className="appIconBtn"
                    onClick={deleteDraftLine}
                    disabled={draftCues.length === 0}
                    title={isZh ? "删除当前行" : "Delete this line"}
                    aria-label={isZh ? "删除当前行" : "Delete this line"}
                  >
                    <Trash2 size={20} />
                  </button>
                  <button
                    type="button"
                    className="appIconBtn appCheckBtn"
                    onClick={requestFinishEdit}
                    title={isZh ? "完成并保存" : "Finish & save"}
                    aria-label={isZh ? "完成并保存" : "Finish & save"}
                  >
                    <Check size={23} />
                  </button>
                </>
              )}
            </div>
          </header>

          {/* 2. Lyrics / SRT Panel */}
          <div className="appLyricsArea">
            {liveTranscription && liveTranscription.trackId === currentTrack?.id ? (
              <div className="appLiveTranscribeWrap">
                <div className="appLiveTranscribeBar">
                  <div className="appLiveTranscribeRow">
                    <Loader2 size={14} className="aiSpin" />
                    <span className="appLiveTranscribeLabel">
                      {liveTranscription.stage === "decoding"
                        ? isZh
                          ? "正在准备音频..."
                          : "Preparing audio..."
                        : liveTranscription.stage === "loading"
                        ? isZh
                          ? `正在加载 ${liveTranscription.engine === "tinyasr" ? "TinyASR" : "Whisper"} 模型...`
                          : `Loading ${liveTranscription.engine === "tinyasr" ? "TinyASR" : "Whisper"} model...`
                        : liveTranscription.mode === "align"
                        ? isZh
                          ? "正在校验对齐字幕..."
                          : "Aligning subtitles..."
                        : isZh
                        ? "正在生成字幕..."
                        : "Generating subtitles..."}
                    </span>
                    <span className="appLiveTranscribePct">
                      {liveTranscription.percent}%
                    </span>
                    <button
                      type="button"
                      className="appLiveCancelBtn"
                      onClick={cancelWebTranscription}
                    >
                      {isZh ? "取消" : "Cancel"}
                    </button>
                  </div>
                  <div className="aiProgressTrack">
                    <div
                      className={`aiProgressFill ${
                        liveTranscription.stage === "transcribing" &&
                        liveTranscription.engine === "whisper"
                          ? "isIndeterminate"
                          : ""
                      }`}
                      style={
                        liveTranscription.stage === "transcribing" &&
                        liveTranscription.engine === "whisper"
                          ? undefined
                          : { width: `${Math.max(4, Math.min(100, liveTranscription.percent))}%` }
                      }
                    />
                  </div>
                </div>
                <div className="appLyricsScroll appLiveScroll" ref={liveScrollRef}>
                  {liveTranscription.cues.slice(0, liveCompletedLines).map((cue) => (
                    <div key={cue.id} className="appLyricLine">
                      <p className="appLyricText">{cue.text}</p>
                    </div>
                  ))}
                  {liveCompletedLines < liveTranscription.cues.length && (
                    <div
                      key={liveTranscription.cues[liveCompletedLines].id}
                      className="appLyricLine isCurrent"
                    >
                      <p className="appLyricText">
                        {liveTranscription.cues[liveCompletedLines].text.slice(
                          0,
                          liveVisibleChars
                        )}
                        <span className="appLiveCursor" aria-hidden="true" />
                      </p>
                    </div>
                  )}
                </div>
              </div>
            ) : activeCues.length === 0 ? (
              <div className="appEmptyLyrics">
                <p className="appEmptyTitle">
                  {currentTrack?.audioUrl
                    ? isZh
                      ? "此音频还没有字幕"
                      : "No subtitles for this audio yet"
                    : isZh
                    ? "从一段声音开始"
                    : "Start with a voice"}
                </p>
                {!currentTrack?.audioUrl && (
                  <p className="appEmptySub">
                    {isZh
                      ? "选择本地音频与字幕，或直接拖入整个文件夹"
                      : "Choose local audio and subtitles, or drop a folder"}
                  </p>
                )}
                <div className="appEmptyActions">
                  {currentTrack?.audioUrl ? (
                    <>
                      <button
                        type="button"
                        className="appPrimaryPill"
                        onClick={() => {
                          if (!guardAiWhisperOpen()) return;
                          setAiModalMode("generate");
                          setShowAiModal(true);
                        }}
                      >
                        <Sparkles size={16} />
                        {isZh ? "AI 生成字幕" : "AI Generate Subtitles"}
                      </button>
                      <button
                        type="button"
                        className="appSecondaryPill"
                        onClick={() => subtitleOnlyInputRef.current?.click()}
                      >
                        {isZh ? "添加字幕" : "Add Subtitles"}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="appPrimaryPill"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <FileAudio size={17} />
                        {isZh ? "添加音频 / 字幕文件" : "Add Audio / Subtitle Files"}
                      </button>
                      <button
                        type="button"
                        className="appSecondaryPill"
                        onClick={() => folderInputRef.current?.click()}
                      >
                        <FolderOpen size={17} />
                        {isZh ? "添加文件夹" : "Add Folder"}
                      </button>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div
                className="appLyricsScroll"
                ref={lyricsScrollRef}
                onMouseUp={() => {
                  if (!isEditing && lyricsVisible) {
                    scheduleTranslateSelection(140);
                  }
                }}
              >
                {activeCues.map((cue, index) => {
                  const isCurrent = index === currentSentenceIndex;
                  const isTarget = isEditing && index === editingIndex;
                  return (
                    <div
                      key={cue.id}
                      data-cue-id={cue.id}
                      ref={(node) => {
                        lineRefs.current[cue.id] = node;
                      }}
                      className={`appLyricLine ${isCurrent ? "isCurrent" : ""} ${
                        isTarget ? "isEditTarget" : ""
                      } ${isTimedRangeFormat ? "isSrtCard" : ""}`}
                      onClick={() => {
                        if (isEditing) {
                          setEditingIndex(index);
                        } else {
                          const selText = window.getSelection()?.toString().trim() ?? "";
                          if (selText.length > 0 || suppressNextSeekRef.current) {
                            return;
                          }
                          seekToSentence(index);
                        }
                      }}
                    >
                      {isEditing ? (
                        isTimedRangeFormat ? (
                          <div className="appSrtEditBody">
                            <div className="appSrtTimeRow">
                              <input
                                className="appInlineTs"
                                defaultValue={
                                  activeFormat === "vtt"
                                    ? formatVttTimestamp(cue.startMs)
                                    : formatSrtTimestamp(cue.startMs)
                                }
                                key={`s-${cue.id}-${cue.startMs}`}
                                onBlur={(e) =>
                                  updateDraftLineTimestamp(index, "startMs", e.target.value)
                                }
                              />
                              <span>→</span>
                              <input
                                className="appInlineTs"
                                defaultValue={
                                  activeFormat === "vtt"
                                    ? formatVttTimestamp(cue.endMs)
                                    : formatSrtTimestamp(cue.endMs)
                                }
                                key={`e-${cue.id}-${cue.endMs}`}
                                onBlur={(e) =>
                                  updateDraftLineTimestamp(index, "endMs", e.target.value)
                                }
                              />
                            </div>
                            <textarea
                              className="appLyricTextarea"
                              rows={Math.max(1, cue.text.split("\n").length)}
                              value={cue.text}
                              placeholder={isZh ? "输入字幕文本" : "Enter subtitle text"}
                              onFocus={() => setEditingIndex(index)}
                              onChange={(e) => updateDraftLineText(index, e.target.value)}
                            />
                          </div>
                        ) : (
                          <div className="appLrcEditRow">
                            <button
                              type="button"
                              className={`appStampIconBtn ${isTarget ? "isTarget" : ""}`}
                              disabled={!isTarget}
                              onClick={(e) => {
                                e.stopPropagation();
                                stampLrcAndNext();
                              }}
                              title={
                                isTarget
                                  ? isZh
                                    ? `将本行时间戳改为 ${formatClockMs(positionMs)}（Ctrl + Enter）`
                                    : `Set timestamp to ${formatClockMs(positionMs)} (Ctrl + Enter)`
                                  : isZh
                                  ? "先点击选中该行"
                                  : "Select this line first"
                              }
                            >
                              <Clock size={18} />
                            </button>
                            <div className="appLrcEditMain">
                              <input
                                className="appInlineTsLrc"
                                defaultValue={formatLrcTimestamp(cue.startMs)}
                                key={`ls-${cue.id}-${cue.startMs}`}
                                onBlur={(e) =>
                                  updateDraftLineTimestamp(index, "startMs", e.target.value)
                                }
                              />
                              <textarea
                                className="appLyricTextarea"
                                rows={1}
                                value={cue.text}
                                placeholder={isZh ? "输入字幕文本" : "Enter subtitle text"}
                                onFocus={() => setEditingIndex(index)}
                                onChange={(e) => updateDraftLineText(index, e.target.value)}
                              />
                            </div>
                          </div>
                        )
                      ) : (
                        <p className="appLyricText">
                          {cue.text || (isZh ? "（空行）" : "(Empty line)")}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {!(liveTranscription && liveTranscription.trackId === currentTrack?.id) &&
              !isEditing &&
              lyricsVisible &&
              subtitleTracks.length > 1 && (
              <button
                type="button"
                className="appTrackSwitchBtn"
                onClick={cycleSubtitleTrack}
                title={
                  isZh
                    ? `切换字幕（当前：${activeSubtitleTrack?.label ?? ""}）`
                    : `Switch subtitle (current: ${activeSubtitleTrack?.label ?? ""})`
                }
                aria-label={isZh ? "切换字幕" : "Switch subtitle"}
              >
                <Layers size={16} />
                <span>
                  {Math.max(1, activeSubtitleIndex + 1)}/{subtitleTracks.length}
                </span>
              </button>
            )}

            {!(liveTranscription && liveTranscription.trackId === currentTrack?.id) &&
              !isEditing &&
              !lyricsVisible &&
              activeCues.length > 0 && (
              <div
                className="appHiddenOverlay"
                onClick={() => setLyricsVisible(true)}
                role="button"
                tabIndex={0}
              >
                <span className="appShowLyricsBtn">
                  {isZh ? "显示字幕" : "Show subtitles"}
                </span>
              </div>
            )}
          </div>

          {/* 3. Edit-mode Stamp Bar OR Normal Action Row */}
          {isEditing ? (
            <div className="appEditBottomBar">
              {isTimedRangeFormat ? (
                <div className="appSrtStampRow">
                  <button type="button" className="appSecondaryPill" onClick={stampSrtStart}>
                    {isZh ? "标记开始" : "Mark start"}
                  </button>
                  <button type="button" className="appPrimaryPill" onClick={stampSrtEndAndNext}>
                    {isZh ? "标记结束并下一句" : "Mark end & next"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="appPrimaryPill appFullStampBtn"
                  onClick={stampLrcAndNext}
                >
                  <Timer size={18} />
                  {isZh
                    ? `记录当前时刻并跳到下一句 (${formatClockMs(positionMs)})`
                    : `Stamp [${formatClockMs(positionMs)}] & Next`}
                </button>
              )}
              <div className="appEditMicroTools">
                <button type="button" className="appMicroBtn" onClick={() => shiftDraftAll(-200)}>
                  -200ms
                </button>
                <button type="button" className="appMicroBtn" onClick={() => shiftDraftAll(200)}>
                  +200ms
                </button>
                <button
                  type="button"
                  className="appMicroBtn"
                  onClick={() => downloadExport("lrc", draftCues)}
                >
                  <Download size={13} /> .lrc
                </button>
                <button
                  type="button"
                  className="appMicroBtn"
                  onClick={() => downloadExport("srt", draftCues)}
                >
                  <Download size={13} /> .srt
                </button>
                <button
                  type="button"
                  className="appMicroBtn"
                  onClick={() => downloadExport("vtt", draftCues)}
                >
                  <Download size={13} /> .vtt
                </button>
                <button
                  type="button"
                  className="appMicroBtn"
                  onClick={() => downloadExport("txt", draftCues)}
                >
                  <Download size={13} /> .txt
                </button>
              </div>
            </div>
          ) : (
            <div className="appActionRow">
              <button
                type="button"
                className="appIconBtn"
                disabled={activeCues.length === 0}
                onClick={() => setLyricsVisible((v) => !v)}
                title={
                  lyricsVisible
                    ? isZh
                      ? "隐藏字幕"
                      : "Hide subtitles"
                    : isZh
                    ? "显示字幕"
                    : "Show subtitles"
                }
                aria-label={isZh ? "显示或隐藏字幕" : "Toggle subtitles"}
              >
                {lyricsVisible ? <EyeOff size={24} /> : <Eye size={24} />}
              </button>

              {lyricsVisible ? (
                <button
                  type="button"
                  className="appIconBtn"
                  disabled={activeCues.length === 0}
                  onClick={enterEditMode}
                  title={isZh ? "编辑字幕与时间轴同步" : "Edit & sync subtitles"}
                  aria-label={isZh ? "编辑字幕" : "Edit subtitles"}
                >
                  <Pencil size={23} />
                </button>
              ) : (
                <span style={{ width: 44 }} />
              )}
            </div>
          )}

          {/* 4. Bottom GlassPlayerControls */}
          <div className="appGlassPanel">
            <div className="appTransportRow">
              <button
                type="button"
                className="appIconBtn"
                disabled={currentTrackIndex <= 0}
                onClick={() => selectTrack(currentTrackIndex - 1, isPlaying)}
                title={isZh ? "上一曲" : "Previous track"}
                aria-label={isZh ? "上一曲" : "Previous track"}
              >
                <SkipBack size={24} />
              </button>

              <button
                type="button"
                className="appIconBtn"
                disabled={activeCues.length === 0}
                onClick={seekPreviousSentence}
                title={isZh ? "上一句" : "Previous sentence"}
                aria-label={isZh ? "上一句" : "Previous sentence"}
              >
                <Rewind size={26} />
              </button>

              <button
                type="button"
                className="appPlayMainBtn"
                disabled={!currentTrack?.audioUrl}
                onClick={togglePlay}
                title={isPlaying ? (isZh ? "暂停" : "Pause") : isZh ? "播放" : "Play"}
                aria-label={isPlaying ? "Pause" : "Play"}
              >
                {isPlaying ? (
                  <Pause size={44} fill="currentColor" />
                ) : (
                  <Play size={44} fill="currentColor" />
                )}
              </button>

              <button
                type="button"
                className="appIconBtn"
                disabled={activeCues.length === 0}
                onClick={seekNextSentence}
                title={isZh ? "下一句" : "Next sentence"}
                aria-label={isZh ? "下一句" : "Next sentence"}
              >
                <FastForward size={26} />
              </button>

              <button
                type="button"
                className="appIconBtn"
                disabled={currentTrackIndex < 0 || currentTrackIndex >= playlist.length - 1}
                onClick={() => selectTrack(currentTrackIndex + 1, isPlaying)}
                title={isZh ? "下一曲" : "Next track"}
                aria-label={isZh ? "下一曲" : "Next track"}
              >
                <SkipForward size={24} />
              </button>
            </div>

            <div className="appProgressRow">
              <span className="appTimeNum">{formatClock(positionMs)}</span>
              <input
                type="range"
                className="appSeekRange"
                min={0}
                max={Math.max(durationMs, 1)}
                value={Math.min(positionMs, Math.max(durationMs, 1))}
                disabled={!currentTrack?.audioUrl || durationMs === 0}
                onChange={(e) => seekToMs(Number.parseInt(e.target.value, 10))}
                aria-label={isZh ? "播放进度" : "Playback progress"}
              />
              <span className="appTimeNum appTimeRight">-{formatClock(remainingMs)}</span>
            </div>

            <div className="appOptionsRow">
              <div className="appOptionLeft">
                <button
                  type="button"
                  className="appSpeedBtn"
                  onClick={() => setShowSpeedMenu((v) => !v)}
                  title={isZh ? "倍速" : "Playback speed"}
                >
                  {formatRateLabel(rate)}
                </button>
                {showSpeedMenu && (
                  <div className="appSpeedMenu">
                    {RATES.map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={rate === r ? "isSelected" : ""}
                        onClick={() => {
                          setRate(r);
                          setShowSpeedMenu(false);
                        }}
                      >
                        <span>{rate === r ? "✓" : ""}</span>
                        <span>{formatRateLabel(r)}x</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="appOptionCenter">
                <div className="appTooltipWrap">
                  <button
                    type="button"
                    className={`appLoopFrameBtn ${loopEnabled ? "isActive" : ""}`}
                    onPointerDown={handleLoopPointerDown}
                    onPointerUp={clearLoopLongPressTimer}
                    onPointerLeave={clearLoopLongPressTimer}
                    onPointerCancel={clearLoopLongPressTimer}
                    onClick={handleLoopClick}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      clearLoopLongPressTimer();
                      openLoopSettingsDialog();
                    }}
                    title={
                      loopEnabled
                        ? isZh
                          ? `单句循环：${loopCount} 次，间隔 ${loopIntervalSec} 秒。点击叠加（1-5次），长按自定义。`
                          : `Repeat sentence: ${loopCount} times, ${loopIntervalSec}s interval. Click to cycle 1-5, long press to customize.`
                        : isZh
                        ? `单句循环：点击开启并叠加（1-5次），长按自定义次数与间隔（当前 ${loopIntervalSec} 秒）。`
                        : `Repeat sentence: click to cycle 1-5 times, long press to customize count & interval (${loopIntervalSec}s).`
                    }
                    aria-label={isZh ? "单句循环" : "Single sentence loop"}
                  >
                    <svg viewBox="0 0 60 60" width="46" height="46" aria-hidden>
                      <path
                        d="M10 24 L10 16 Q10 10 16 10 L48 10 M42 4 L48 10 L42 16 M50 34 L50 42 Q50 48 44 48 L12 48 M18 42 L12 48 L18 54"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    {loopEnabled && loopRemaining > 0 && (
                      <span className="appLoopCount">{loopRemaining}</span>
                    )}
                    <span
                      className={`appLoopIntervalBadge ${loopEnabled ? "isActive" : ""}`}
                      aria-label={isZh ? `间隔 ${loopIntervalSec} 秒` : `${loopIntervalSec}s interval`}
                    >
                      {loopIntervalSec}s
                    </span>
                  </button>
                  <span className="appTooltipBubble" role="tooltip">
                    {loopEnabled
                      ? isZh
                        ? `单句循环：${loopCount} 次，间隔 ${loopIntervalSec} 秒 · 点击 1-5 叠加 · 长按自定义`
                        : `Loop: ${loopCount}×, ${loopIntervalSec}s gap · Click 1–5 · Long press to edit`
                      : isZh
                      ? "单句循环：点击 1→5 次叠加 · 长按自定义次数与间隔"
                      : "Repeat sentence: click 1→5× · Long press to customize"}
                  </span>
                </div>
              </div>

              <div className="appOptionRight">
                <button
                  type="button"
                  className="appIconBtn"
                  disabled={isEditing}
                  onClick={cyclePlayMode}
                  title={
                    playMode === "shuffle"
                      ? isZh
                        ? "随机播放"
                        : "Shuffle"
                      : playMode === "singleLoop"
                      ? isZh
                        ? "单曲循环"
                        : "Single track loop"
                      : isZh
                      ? "顺序播放"
                      : "Sequential play"
                  }
                  aria-label={isZh ? "切换播放模式" : "Toggle play mode"}
                >
                  {playMode === "shuffle" ? (
                    <Shuffle size={24} />
                  ) : playMode === "singleLoop" ? (
                    <Repeat size={24} />
                  ) : (
                    <ListMusic size={24} />
                  )}
                </button>
              </div>
            </div>
          </div>

          {toast && <div className="appToast">{toast}</div>}

          {/* === Floating Subtitle Word Translation Popover (1:1 EchoLine App Style) === */}
          {translateAnchor && !isEditing && lyricsVisible && (
            <SubtitleTranslatePopover
              anchor={translateAnchor}
              uiLang={lang}
              onClose={() => dismissTranslatePopover(true)}
            />
          )}

          {/* === Playlist Drawer (Scoped INSIDE the player frame) === */}
          {showPlaylistDrawer && (
            <div className="appFrameOverlay" onClick={() => setShowPlaylistDrawer(false)}>
              <div className="appFrameDrawer" onClick={(e) => e.stopPropagation()}>
                <div className="appDrawerHeader">
                  <strong>
                    {isZh ? `播放列表 (${playlist.length})` : `Playlist (${playlist.length})`}
                  </strong>
                  <div style={{ display: "flex", gap: 4 }}>
                    {playlist.length > 0 && (
                      <button
                        type="button"
                        className="appIconBtn"
                        onClick={clearPlaylistAndCache}
                        title={isZh ? "清空列表" : "Clear playlist"}
                      >
                        <Trash2 size={18} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="appIconBtn"
                      onClick={() => setShowPlaylistDrawer(false)}
                    >
                      <X size={20} />
                    </button>
                  </div>
                </div>
                <div className="appDrawerList">
                  {playlist.map((tr, idx) => (
                    <button
                      key={tr.id}
                      type="button"
                      className={`appDrawerItem ${idx === currentTrackIndex ? "isActive" : ""}`}
                      onClick={() => selectTrack(idx, true)}
                    >
                      <span className="appDrawerTitle">{tr.title}</span>
                      <span className="appDrawerMeta">
                        {tr.cues.length > 0
                          ? `${tr.subtitleFormat.toUpperCase()} · ${tr.cues.length}`
                          : isZh
                          ? "无字幕"
                          : "No sub"}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
        </div>
      </header>

      {/* === Homepage-Style 3-Card Feature Showcase === */}
      {!proOnly && (
        <>
          <section className="webFeaturesSection" aria-label={isZh ? "功能展示" : "Web Player Features"}>
        <div className="webSectionTitle">
          <h2>{isZh ? "Web 版核心功能" : "Built for Local Subtitle Sync & Editing"}</h2>
          <p>
            {isZh
              ? "浏览器内开箱即用，完整覆盖字幕同步播放、手动精修校准与多格式下载保存"
              : "Everything you need for local LRC / SRT playback, manual timing calibration, and instant export"}
          </p>
        </div>
        <div className="webFeaturesGrid">
          <article className="webFeatureCard">
            <div className="webFeatureIcon" aria-hidden="true">
              <Play size={22} />
            </div>
            <h3>{isZh ? "同步字幕播放" : "Synced LRC & SRT Playback"}</h3>
            <p>
              {isZh
                ? "点击右上角 + 添加本地音频、字幕或整个文件夹，自动匹配同名 LRC / SRT。支持点击任意一句跳转、选中字幕单词自动翻译、1–5 次单句循环叠加及 0.5x–2.0x 倍速跟读。"
                : "Tap + to load local audio, subtitles, or entire folders with automatic LRC / SRT pairing. Jump to any sentence, select any word for instant translation, stack 1–5× sentence loops, and adjust playback speed."}
            </p>
          </article>

          <article className="webFeatureCard">
            <div className="webFeatureIcon" aria-hidden="true">
              <Pencil size={22} />
            </div>
            <h3>{isZh ? "修改同步信息" : "Manual Subtitle & Sync Editing"}</h3>
            <p>
              {isZh
                ? "点击字幕区下方编辑按钮即可进入 App 同款编辑模式：支持直接修改文本、多行 SRT 编辑、一键按当前播放点打标起止时间戳、增删字幕行与整体时间轴微调，边听边校准。"
                : "Tap the Edit button to enter the App-identical edit mode: revise text inline, edit multi-line SRT cues, stamp current playback position to start/end timestamps, insert or delete lines, and shift timing live."}
            </p>
          </article>

          <article className="webFeatureCard">
            <div className="webFeatureIcon" aria-hidden="true">
              <Download size={22} />
            </div>
            <h3>{isZh ? "下载保存与本地缓存" : "Download, Export & Auto-Cache"}</h3>
            <p>
              {isZh
                ? "添加或精修字幕后，点击右上角下载按钮即可自由导出为标准 .lrc、.srt 字幕或无时间轴 .txt 纯文本；音频、字幕与播放进度自动缓存在浏览器本地，切页返回无缝续播。"
                : "Click Download at top-right to export cleanly as .lrc, .srt, or plain .txt without timestamps. Audio, subtitles, and playback progress stay cached locally in your browser when navigating across pages."}
            </p>
          </article>
        </div>

        {/* === Native App Conversion CTA & Related Subtitle Player Guides === */}
        <div className="webAppCtaBand">
          <div className="webAppCtaCopy">
            <span className="webHeroTag" style={{ marginBottom: 12 }}>
              {isZh ? "EchoLine 回声笺全平台客户端" : "EchoLine Native App"}
            </span>
            <h3>
              {isZh
                ? "没有字幕文件？用 EchoLine App 本地离线 AI 一键生成 LRC / SRT"
                : "No subtitle file yet? Generate LRC & SRT offline with EchoLine App"}
            </h3>
            <p>
              {isZh
                ? "在 iPhone、iPad、Mac 与 Android 客户端中，内置量化 Whisper 离线识别引擎，无需联网、不限时长自动生成高精度字幕，还支持毫秒级波形精修与生词翻译。"
                : "On iOS, macOS, and Android, EchoLine includes on-device Whisper AI transcription to turn raw podcasts and audiobooks into synced LRC/SRT subtitles offline—plus waveform fine-tuning and translation."}
            </p>
            <div className="webAppCtaGuides">
              <a
                href={
                  isZh
                    ? "/articles/zh/how-to-play-mp3-with-srt-or-lrc-subtitles"
                    : "/articles/how-to-play-mp3-with-srt-or-lrc-subtitles"
                }
              >
                {isZh
                  ? "教程：如何给本地 MP3 挂载 SRT / LRC 字幕播放 →"
                  : "Guide: How to Play MP3 Audio with SRT or LRC Subtitles →"}
              </a>
              <a
                href={
                  isZh
                    ? "/articles/zh/best-lrc-srt-subtitle-audio-player-ios-mac-android-web"
                    : "/articles/best-lrc-srt-subtitle-audio-player-ios-mac-android-web"
                }
              >
                {isZh
                  ? "推荐：2026 好用的 LRC / SRT 字幕音频播放器对比 →"
                  : "Guide: Best LRC & SRT Subtitle Audio Player (iOS, Mac, Android & Web) →"}
              </a>
            </div>
          </div>
          <div className="webAppCtaButtons">
            <a
              className="webCtaBtn webCtaApple"
              href={
                isZh
                  ? "https://apps.apple.com/cn/app/id6829430618"
                  : "https://apps.apple.com/app/id6829430618"
              }
              target="_blank"
              rel="noopener noreferrer"
            >
              {isZh ? "App Store 下载（iOS / Mac）" : "Download on App Store"}
            </a>
            <a
              className="webCtaBtn webCtaGoogle"
              href="https://play.google.com/store/apps/details?id=com.ming27.echoline"
              target="_blank"
              rel="noopener noreferrer"
            >
              {isZh ? "Google Play 下载（Android）" : "Get it on Google Play"}
            </a>
            <a className="webCtaBtn webCtaHome" href={`/?lang=${lang}`}>
              {isZh ? "查看 EchoLine 完整介绍" : "Explore EchoLine Features"}
            </a>
          </div>
        </div>
      </section>

      {extraSeoSection ?? null}

      {/* === Minimal Page Footer (Copyright Only) === */}
      <footer className="webMinimalFooter">© 2026 EchoLine 回声笺 保留所有权利</footer>
        </>
      )}

      {/* === Centered Import Dialog (Matching AI & Confirm Dialogs) === */}
      {showImportSheet && (
        <div className="appModalBackdrop" onClick={() => setShowImportSheet(false)}>
          <div className="appDialog appActionDialog" onClick={(e) => e.stopPropagation()}>
            <div className="aiModalHeader">
              <h3>{isZh ? "添加音频" : "Add Audio"}</h3>
              <button
                type="button"
                className="appIconBtn aiCloseBtn"
                onClick={() => setShowImportSheet(false)}
                aria-label={isZh ? "关闭" : "Close"}
              >
                <X size={18} />
              </button>
            </div>
            <div className="appActionDialogList">
              <button
                type="button"
                className="appSheetItem"
                onClick={() => {
                  setShowImportSheet(false);
                  fileInputRef.current?.click();
                }}
              >
                <FileAudio size={21} />
                <div>
                  <strong>{isZh ? "添加音频 / 字幕文件" : "Add Audio / Subtitle Files"}</strong>
                  <span>
                    {isZh
                      ? "支持 MP3、WAV、M4A、OGG 与 .lrc / .srt / .vtt 字幕文件"
                      : "Supports MP3, WAV, M4A, OGG and .lrc / .srt / .vtt files"}
                  </span>
                </div>
              </button>
              <button
                type="button"
                className="appSheetItem"
                onClick={() => {
                  setShowImportSheet(false);
                  folderInputRef.current?.click();
                }}
              >
                <FolderOpen size={21} />
                <div>
                  <strong>{isZh ? "添加文件夹" : "Add Folder"}</strong>
                  <span>
                    {isZh
                      ? "自动扫描文件夹内音频并匹配同名 .lrc / .srt / .vtt 字幕"
                      : "Automatically pairs audio files with matching .lrc / .srt / .vtt subtitles"}
                  </span>
                </div>
              </button>
            </div>
            <div className="appDialogActions">
              <button
                type="button"
                className="appGhostPill"
                onClick={() => setShowImportSheet(false)}
              >
                {isZh ? "取消" : "Cancel"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === Pro Upgrade Prompt Dialog (Free Web Player) === */}
      {proUpgradeFeature && (
        <div className="appModalBackdrop" onClick={() => setProUpgradeFeature(null)}>
          <div className="appDialog" onClick={(e) => e.stopPropagation()}>
            <h3>{isZh ? "升级到回声笺 EchoLine Pro" : "Upgrade to EchoLine Pro"}</h3>
            <p>
              {proUpgradeFeature === "aiDuration"
                ? isZh
                  ? "免费版 AI 离线转字幕单次试用支持 3 分钟以内音频。升级 Pro 版（一次买断，绑 3 台设备）即可解锁不限时长、无限次离线 AI 识别、整篇翻译与全格式导出。"
                  : "Free trial AI transcription supports audio up to 3 minutes. Upgrade to EchoLine Pro (one-time license, 3 devices) for unlimited audio length, unlimited offline AI, and unlimited exports."
                : proUpgradeFeature === "ai"
                ? isZh
                  ? `免费版的 ${FREE_AI_TRIAL_LIMIT} 次 AI 试用额度已用完。升级 Pro 版（一次买断，绑 3 台设备）即可解锁无限次、不限时长的离线 AI 生成字幕、文本对齐与整篇翻译。`
                  : `Your ${FREE_AI_TRIAL_LIMIT} free AI trial uses have been used. Upgrade to EchoLine Pro (one-time license, 3 devices) for unlimited offline AI transcription, alignment, and full-subtitle translation.`
                : isZh
                ? `免费版的 ${FREE_EXPORT_TRIAL_LIMIT} 次字幕下载试用额度已用完。升级 Pro 版（一次买断，绑 3 台设备）即可永久无限次导出 LRC / SRT / VTT / TXT 字幕。`
                : `Your ${FREE_EXPORT_TRIAL_LIMIT} free subtitle export trials have been used. Upgrade to EchoLine Pro (one-time license, 3 devices) for unlimited LRC / SRT / VTT / TXT exports.`}
            </p>
            <div className="appDialogActions">
              <button
                type="button"
                className="appGhostPill"
                onClick={() => setProUpgradeFeature(null)}
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                className="appPrimaryPill"
                onClick={() => {
                  window.location.href = "/pro";
                }}
              >
                {isZh ? "前往 Pro 版" : "Go to Pro"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === Centered Download Subtitles Dialog === */}
      {showDownloadSheet && (
        <div className="appModalBackdrop" onClick={() => setShowDownloadSheet(false)}>
          <div className="appDialog appActionDialog" onClick={(e) => e.stopPropagation()}>
            <div className="aiModalHeader">
              <h3>{isZh ? "选择下载字幕格式" : "Choose Download Format"}</h3>
              <button
                type="button"
                className="appIconBtn aiCloseBtn"
                onClick={() => setShowDownloadSheet(false)}
                aria-label={isZh ? "关闭" : "Close"}
              >
                <X size={18} />
              </button>
            </div>
            {!allowAiAndExport && (
              <div className="appTrialBanner">
                <span>
                  {isZh
                    ? `免费试用：剩余 ${exportTrialRemaining} / ${FREE_EXPORT_TRIAL_LIMIT} 次下载`
                    : `Free trial: ${exportTrialRemaining} / ${FREE_EXPORT_TRIAL_LIMIT} downloads left`}
                </span>
                <a href="/pro">{isZh ? "升级 Pro 无限次 →" : "Unlimited in Pro →"}</a>
              </div>
            )}
            <div className="appActionDialogList">
              <button
                type="button"
                className="appSheetItem"
                onClick={() => downloadExport("lrc")}
              >
                <Download size={20} />
                <div>
                  <strong>{isZh ? "下载 LRC 字幕 (.lrc)" : "Download LRC (.lrc)"}</strong>
                  <span>
                    {isZh
                      ? "标准歌词时间轴格式 [mm:ss.xxx]"
                      : "Standard synced lyrics format [mm:ss.xxx]"}
                  </span>
                </div>
              </button>
              <button
                type="button"
                className="appSheetItem"
                onClick={() => downloadExport("srt")}
              >
                <Download size={20} />
                <div>
                  <strong>{isZh ? "下载 SRT 字幕 (.srt)" : "Download SRT (.srt)"}</strong>
                  <span>
                    {isZh
                      ? "标准影视起止时间字幕格式 HH:MM:SS,mmm"
                      : "SubRip subtitle format with start & end timestamps"}
                  </span>
                </div>
              </button>
              <button
                type="button"
                className="appSheetItem"
                onClick={() => downloadExport("vtt")}
              >
                <Download size={20} />
                <div>
                  <strong>{isZh ? "下载 VTT 字幕 (.vtt)" : "Download VTT (.vtt)"}</strong>
                  <span>
                    {isZh
                      ? "标准 WebVTT 网页视频字幕格式 HH:MM:SS.mmm"
                      : "Standard WebVTT subtitle format with start & end timestamps"}
                  </span>
                </div>
              </button>
              <button
                type="button"
                className="appSheetItem"
                onClick={() => downloadExport("txt")}
              >
                <FileText size={20} />
                <div>
                  <strong>{isZh ? "下载纯文本 (.txt)" : "Download Plain Text (.txt)"}</strong>
                  <span>
                    {isZh
                      ? "去除全部时间轴，仅保留纯字幕文字"
                      : "Clean subtitle text without timestamps"}
                  </span>
                </div>
              </button>
            </div>
            <div className="appDialogActions">
              <button
                type="button"
                className="appGhostPill"
                onClick={() => setShowDownloadSheet(false)}
              >
                {isZh ? "取消" : "Cancel"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === Full Subtitle Translation Modal (Non-destructive, adds a cached subtitle track) === */}
      {showFullTranslateModal && currentTrack && (originalSubtitleTrack?.cues ?? currentTrack.cues).length > 0 && (
        <FullSubtitleTranslateModal
          isZh={isZh}
          sourceCues={originalSubtitleTrack?.cues ?? currentTrack.cues}
          onClose={() => setShowFullTranslateModal(false)}
          onTranslated={(translatedCues, targetLang, bilingual) => {
            const langLabel = getLangDisplayLabel(targetLang, isZh);
            const label = bilingual
              ? `${langLabel} (${isZh ? "双语" : "Bilingual"})`
              : langLabel;
            const newSubId = nextSubtitleTrackId();
            const fmt = originalSubtitleTrack?.format ?? currentTrack.subtitleFormat;
            const translatedTrack: WebSubtitleTrack = {
              id: newSubId,
              label,
              fileName: null,
              format: fmt,
              cues: translatedCues,
              isTranslation: true
            };
            setPlaylist((prev) =>
              prev.map((tr, idx) => {
                if (idx !== currentTrackIndex) return tr;
                const merged = [...tr.subtitleTracks];
                const existingIdx = merged.findIndex(
                  (s) => s.isTranslation && s.label === label
                );
                let activeId = newSubId;
                if (existingIdx >= 0) {
                  activeId = merged[existingIdx].id;
                  merged[existingIdx] = { ...translatedTrack, id: activeId };
                } else {
                  merged.push(translatedTrack);
                }
                return {
                  ...tr,
                  cues: translatedCues,
                  subtitleTracks: merged,
                  activeSubtitleTrackId: activeId
                };
              })
            );
            setShowFullTranslateModal(false);
            setLyricsVisible(true);
            if (!allowAiAndExport) {
              const left = Math.max(0, aiTrialRemaining - 1);
              consumeFreeTrial("ai");
              showToast(
                isZh
                  ? `已生成「${label}」字幕（免费 AI 试用剩余 ${left} 次）`
                  : `Generated "${label}" subtitles (${left} free AI trials left)`
              );
            } else {
              showToast(
                isZh
                  ? `已生成「${label}」字幕，已缓存且可随时切换`
                  : `Generated "${label}" subtitles (cached & switchable)`
              );
            }
          }}
        />
      )}

      {/* === Browser Offline ASR Modal (TinyASR + Whisper Base) === */}
      {showAiModal && currentTrack?.audioUrl && (
        <AiWhisperModal
          isZh={isZh}
          mode={aiModalMode}
          existingCues={aiModalMode === "align" ? activeCues : []}
          onClose={() => setShowAiModal(false)}
          onStart={(params) => {
            void startWebTranscription(params);
          }}
        />
      )}

      {/* === Confirm Discard Edit Dialog === */}
      {showDiscardDialog && (
        <div className="appModalBackdrop" onClick={() => setShowDiscardDialog(false)}>
          <div className="appDialog" onClick={(e) => e.stopPropagation()}>
            <h3>{isZh ? "放弃字幕修改？" : "Discard subtitle changes?"}</h3>
            <p>
              {isZh
                ? "字幕有未保存修改，返回后这些修改会丢失。"
                : "Your subtitle changes have not been saved. Going back will discard them."}
            </p>
            <div className="appDialogActions">
              <button
                type="button"
                className="appGhostPill"
                onClick={() => setShowDiscardDialog(false)}
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button type="button" className="appPrimaryPill" onClick={discardEdit}>
                {isZh ? "放弃" : "Discard"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === Confirm Save Edit Dialog === */}
      {showSaveDialog && (
        <div className="appModalBackdrop" onClick={() => setShowSaveDialog(false)}>
          <div className="appDialog" onClick={(e) => e.stopPropagation()}>
            <h3>{isZh ? "保存字幕修改？" : "Save subtitle changes?"}</h3>
            <p>
              {isZh
                ? "可保存在浏览器缓存中继续播放，或同时导出修改后的字幕文件。"
                : "Save changes to browser cache, or save and download the updated subtitle file."}
            </p>
            <div className="appDialogActions">
              <button
                type="button"
                className="appGhostPill"
                onClick={() => setShowSaveDialog(false)}
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button type="button" className="appGhostPill" onClick={discardEdit}>
                {isZh ? "不保存" : "Do not save"}
              </button>
              <button type="button" className="appSecondaryPill" onClick={() => commitEdit(false)}>
                {isZh ? "仅保存" : "Save"}
              </button>
              <button type="button" className="appPrimaryPill" onClick={() => commitEdit(true)}>
                {isZh ? `保存并导出 .${activeFormat}` : `Save & Export .${activeFormat}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === Sentence Loop Settings Dialog === */}
      {showLoopDialog && (
        <div className="appModalBackdrop" onClick={() => setShowLoopDialog(false)}>
          <div className="appDialog" onClick={(e) => e.stopPropagation()}>
            <h3>{isZh ? "单句循环设置" : "Sentence Loop Settings"}</h3>
            <label className="appDialogField appDialogFieldInline">
              <span>{isZh ? "循环次数 (1-99)" : "Repeat count (1-99)"}</span>
              <input
                type="number"
                min={1}
                max={99}
                value={loopDraftCount}
                onChange={(e) => setLoopDraftCount(e.target.value)}
              />
            </label>
            <label className="appDialogField appDialogFieldInline">
              <span>{isZh ? "间隔秒数 (0-30)" : "Interval seconds (0-30)"}</span>
              <input
                type="number"
                min={0}
                max={30}
                value={loopDraftInterval}
                onChange={(e) => setLoopDraftInterval(e.target.value)}
              />
            </label>
            <label className="appDialogCheckbox">
              <input
                type="checkbox"
                checked={loopDraftKeep}
                onChange={(e) => setLoopDraftKeep(e.target.checked)}
              />
              <span>
                {isZh ? "下一句保留循环次数" : "Keep repeat count for next sentence"}
              </span>
            </label>
            <div className="appDialogActions">
              <button
                type="button"
                className="appGhostPill"
                onClick={() => setShowLoopDialog(false)}
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                className="appPrimaryPill"
                onClick={() => {
                  const c = Math.max(1, Math.min(99, Number.parseInt(loopDraftCount, 10) || 1));
                  const iv = Math.max(0, Math.min(30, Number.parseInt(loopDraftInterval, 10) || 0));
                  cancelPendingLoopWait();
                  setLoopCount(c);
                  setLoopRemaining(c);
                  setLoopIntervalSec(iv);
                  setLoopKeepAcrossSentences(loopDraftKeep);
                  setLoopEnabled(true);
                  const target = currentSentence ?? activeCues[0];
                  if (target) setLoopTargetId(target.id);
                  setShowLoopDialog(false);
                }}
              >
                {isZh ? "保存" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
