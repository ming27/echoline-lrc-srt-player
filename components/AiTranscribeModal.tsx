"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Cpu, Download, Globe, Loader2, Sparkles, X } from "lucide-react";
import {
  BROWSER_WHISPER_MODELS,
  getWhisperModelCachedSync,
  HF_HOSTS,
  isWhisperModelCached,
  transcribeWithBrowserWhisper,
  type WhisperProgressEvent
} from "@/lib/ai/browserWhisper";
import type { SubtitleCue } from "@/lib/subtitles/parser";

type ModeTab = "browser" | "api";
type ProviderType = "openai" | "whispercpp";

interface ApiPreset {
  id: string;
  labelZh: string;
  labelEn: string;
  providerType: ProviderType;
  baseUrl: string;
  model: string;
  needsKey: boolean;
}

const API_PRESETS: ApiPreset[] = [
  {
    id: "openai",
    labelZh: "OpenAI Whisper",
    labelEn: "OpenAI Whisper",
    providerType: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "whisper-1",
    needsKey: true
  },
  {
    id: "groq",
    labelZh: "Groq（高速免费额度）",
    labelEn: "Groq (Fast Free Tier)",
    providerType: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "whisper-large-v3-turbo",
    needsKey: true
  },
  {
    id: "siliconflow",
    labelZh: "硅基流动 SiliconFlow",
    labelEn: "SiliconFlow",
    providerType: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "FunAudioLLM/SenseVoiceSmall",
    needsKey: true
  },
  {
    id: "faster-whisper",
    labelZh: "本地 faster-whisper / Speaches",
    labelEn: "Local faster-whisper / Speaches",
    providerType: "openai",
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "Systran/faster-whisper-small",
    needsKey: false
  },
  {
    id: "whispercpp",
    labelZh: "本地 whisper.cpp server",
    labelEn: "Local whisper.cpp server",
    providerType: "whispercpp",
    baseUrl: "http://127.0.0.1:8080",
    model: "",
    needsKey: false
  }
];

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

const STORAGE_KEY = "echoline_ai_api_config_v1";

interface SavedApiConfig {
  providerType: ProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
  language: string;
}

export function AiTranscribeModal({
  isZh,
  trackTitle,
  audioName,
  audioUrl,
  durationMs = 0,
  onClose,
  onGenerated
}: {
  isZh: boolean;
  trackTitle: string;
  audioName: string;
  audioUrl: string;
  durationMs?: number;
  onClose: () => void;
  onGenerated: (cues: SubtitleCue[], summary: string) => void;
}) {
  const [tab, setTab] = useState<ModeTab>("browser");
  const [browserModelId, setBrowserModelId] = useState<string>(BROWSER_WHISPER_MODELS[0].id);
  const [mirror, setMirror] = useState<"global" | "chinaMirror">(isZh ? "chinaMirror" : "global");
  const [language, setLanguage] = useState<string>("auto");

  // Compatible API config
  const [providerType, setProviderType] = useState<ProviderType>("openai");
  const [baseUrl, setBaseUrl] = useState<string>("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState<string>("");
  const [model, setModel] = useState<string>("whisper-1");
  const [serverHasEnv, setServerHasEnv] = useState<boolean>(false);

  // Runtime state
  const [cachedModels, setCachedModels] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const m of BROWSER_WHISPER_MODELS) {
      initial[m.id] = getWhisperModelCachedSync(m.id);
    }
    return initial;
  });
  const [downloadingModel, setDownloadingModel] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [progress, setProgress] = useState<WhisperProgressEvent | null>(null);
  const [decodedDurationMs, setDecodedDurationMs] = useState<number>(durationMs);
  const [error, setError] = useState<string>("");
  const abortRef = useRef<AbortController | null>(null);

  const effectiveDurationMs = Math.max(durationMs, decodedDurationMs);
  const isOverFiveMinutes = effectiveDurationMs > 5 * 60 * 1000;

  useEffect(() => {
    setDecodedDurationMs(durationMs);
  }, [durationMs]);

  const selectedModelCached = Boolean(cachedModels[browserModelId]);
  const selectedModelOption =
    BROWSER_WHISPER_MODELS.find((m) => m.id === browserModelId) ?? BROWSER_WHISPER_MODELS[0];

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SavedApiConfig>;
        if (parsed.providerType === "openai" || parsed.providerType === "whispercpp") {
          setProviderType(parsed.providerType);
        }
        if (typeof parsed.baseUrl === "string" && parsed.baseUrl) setBaseUrl(parsed.baseUrl);
        if (typeof parsed.apiKey === "string") setApiKey(parsed.apiKey);
        if (typeof parsed.model === "string") setModel(parsed.model);
        if (typeof parsed.language === "string") setLanguage(parsed.language);
      }
    } catch {
      // ignore storage issues
    }

    // Check if self-hosted server has .env.local AI preset configured
    fetch("/api/transcribe")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: {
        serverConfigured?: boolean;
        defaultBaseUrl?: string;
        defaultModel?: string;
        defaultProvider?: string;
      } | null) => {
        if (!data?.serverConfigured) return;
        setServerHasEnv(true);
        const hasLocal = Boolean(window.localStorage.getItem(STORAGE_KEY));
        if (!hasLocal) {
          if (data.defaultBaseUrl) setBaseUrl(data.defaultBaseUrl);
          if (data.defaultModel) setModel(data.defaultModel);
          if (data.defaultProvider === "whispercpp" || data.defaultProvider === "openai") {
            setProviderType(data.defaultProvider);
          }
        }
      })
      .catch(() => {});

    let active = true;
    void Promise.all(
      BROWSER_WHISPER_MODELS.map(async (m) => [m.id, await isWhisperModelCached(m.id)] as const)
    ).then((entries) => {
      if (!active) return;
      setCachedModels(Object.fromEntries(entries));
    });

    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  function saveApiPrefs(next?: Partial<SavedApiConfig>) {
    try {
      const payload: SavedApiConfig = {
        providerType: next?.providerType ?? providerType,
        baseUrl: next?.baseUrl ?? baseUrl,
        apiKey: next?.apiKey ?? apiKey,
        model: next?.model ?? model,
        language: next?.language ?? language
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore
    }
  }

  function applyPreset(preset: ApiPreset) {
    setProviderType(preset.providerType);
    setBaseUrl(preset.baseUrl);
    setModel(preset.model);
    saveApiPrefs({
      providerType: preset.providerType,
      baseUrl: preset.baseUrl,
      model: preset.model
    });
  }

  function handleCancel() {
    abortRef.current?.abort();
    setRunning(false);
    setDownloadingModel(false);
    setProgress(null);
    onClose();
  }

  async function handleStart() {
    if (running) return;
    setError("");
    const needsDownload = tab === "browser" && !selectedModelCached;
    setDownloadingModel(needsDownload);
    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const audioResp = await fetch(audioUrl, { signal: controller.signal });
      if (!audioResp.ok) {
        throw new Error(isZh ? "无法读取当前音频文件。" : "Failed to read current audio file.");
      }
      const audioBlob = await audioResp.blob();

      if (tab === "browser") {
        setProgress({ stage: "decoding", percent: 5 });
        const { cues, device } = await transcribeWithBrowserWhisper({
          audioBlob,
          modelId: browserModelId,
          language,
          remoteHost: HF_HOSTS[mirror],
          signal: controller.signal,
          onProgress: (evt) => {
            if (typeof evt.durationMs === "number" && evt.durationMs > 0) {
              setDecodedDurationMs(evt.durationMs);
            }
            if (evt.stage === "transcribing") {
              setCachedModels((prev) => ({ ...prev, [browserModelId]: true }));
              setDownloadingModel(false);
            }
            setProgress(evt);
          }
        });
        setCachedModels((prev) => ({ ...prev, [browserModelId]: true }));
        if (cues.length === 0) {
          throw new Error(
            isZh ? "未识别到有效语音内容，请换用 Base 模型或外部 AI 接口重试。" : "No speech detected. Try Whisper Base or an external AI API."
          );
        }
        const summary = isZh
          ? `离线识别完成（${device.toUpperCase()}，共 ${cues.length} 句）`
          : `Offline transcription complete (${device.toUpperCase()}, ${cues.length} lines)`;
        onGenerated(cues, summary);
        onClose();
        return;
      }

      // Compatible AI API mode
      saveApiPrefs();
      if (!baseUrl.trim() && !serverHasEnv) {
        throw new Error(
          isZh
            ? "请填写兼容 AI 接口的 Base URL，或在 .env.local 中配置 AI_TRANSCRIBE_BASE_URL。"
            : "Please enter an API Base URL or set AI_TRANSCRIBE_BASE_URL in .env.local."
        );
      }

      setProgress({ stage: "transcribing", percent: 45 });
      const form = new FormData();
      form.append("file", audioBlob, audioName || "audio.mp3");
      form.append("fileName", audioName || "audio.mp3");
      form.append("providerType", providerType);
      if (baseUrl.trim()) form.append("baseUrl", baseUrl.trim());
      if (apiKey.trim()) form.append("apiKey", apiKey.trim());
      if (model.trim()) form.append("model", model.trim());
      form.append("language", language);

      const res = await fetch("/api/transcribe", {
        method: "POST",
        body: form,
        signal: controller.signal
      });
      const data = (await res.json()) as { cues?: SubtitleCue[]; error?: string };
      if (!res.ok || !data.cues || data.cues.length === 0) {
        throw new Error(data.error || (isZh ? "AI 接口识别失败。" : "AI API transcription failed."));
      }

      const summary = isZh
        ? `AI 字幕生成完成（共 ${data.cues.length} 句）`
        : `AI subtitles generated (${data.cues.length} lines)`;
      onGenerated(data.cues, summary);
      onClose();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
    } finally {
      setRunning(false);
      setDownloadingModel(false);
      setProgress(null);
      abortRef.current = null;
    }
  }

  const isDownloadingStage = running && tab === "browser" && downloadingModel && progress?.stage === "loading";
  const showIndeterminateBar =
    running &&
    progress !== null &&
    (progress.stage === "transcribing" || (!downloadingModel && progress.stage === "loading"));

  const stageLabel = (() => {
    if (!progress) return "";
    if (progress.stage === "decoding") {
      return isZh ? "正在准备音频..." : "Preparing audio...";
    }
    if (progress.stage === "loading") {
      if (downloadingModel) {
        return isZh ? "正在下载离线模型..." : "Downloading offline model...";
      }
      return isZh ? "正在加载本地模型..." : "Loading local model...";
    }
    return tab === "browser"
      ? isZh
        ? "正在本地生成字幕..."
        : "Generating subtitles locally..."
      : isZh
      ? "正在调用 AI 接口转写字幕..."
      : "Transcribing via AI API...";
  })();

  const primaryButtonLabel = (() => {
    if (running) {
      if (isDownloadingStage) {
        return isZh ? "正在下载..." : "Downloading...";
      }
      return isZh ? "正在生成..." : "Generating...";
    }
    if (tab === "browser") {
      if (!selectedModelCached) {
        return isZh ? "先下载后生成" : "Download & Generate";
      }
      return isZh ? "开始本地生成" : "Generate Locally";
    }
    return isZh ? "开始生成字幕" : "Generate Subtitles";
  })();

  return (
    <div
      className="appModalBackdrop"
      onClick={() => {
        if (!running) onClose();
      }}
    >
      <div className="appDialog aiTranscribeDialog" onClick={(e) => e.stopPropagation()}>
        <div className="aiModalHeader">
          <div className="aiModalTitleWrap">
            <Sparkles size={18} className="aiSparkleIcon" />
            <h3>{isZh ? "AI 生成同步字幕" : "AI Subtitle Generation"}</h3>
          </div>
          <button
            type="button"
            className="appIconBtn aiCloseBtn"
            onClick={handleCancel}
            aria-label={isZh ? "关闭" : "Close"}
          >
            <X size={18} />
          </button>
        </div>

        <p className="aiTrackName" title={trackTitle}>
          {trackTitle}
        </p>

        {/* Mode Switch Tabs */}
        <div className="aiTabBar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "browser"}
            className={`aiTabBtn ${tab === "browser" ? "isActive" : ""}`}
            disabled={running}
            onClick={() => {
              setTab("browser");
              setError("");
            }}
          >
            <Cpu size={15} />
            <span>{isZh ? "浏览器离线 Whisper" : "Offline Whisper (Browser)"}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "api"}
            className={`aiTabBtn ${tab === "api" ? "isActive" : ""}`}
            disabled={running}
            onClick={() => {
              setTab("api");
              setError("");
            }}
          >
            <Globe size={15} />
            <span>{isZh ? "兼容 AI 接口" : "Compatible AI API"}</span>
          </button>
        </div>

        {tab === "browser" ? (
          <div className="aiSectionBody">
            <p className="aiHintText">
              {selectedModelCached
                ? isZh
                  ? "所选模型已缓存在本地浏览器，无需再次下载，断网也可直接使用；音频不上传任何服务器。"
                  : "Selected model is already cached in your browser — no download needed, works offline with zero uploads."
                : isZh
                ? `首次使用需下载 ${selectedModelOption.sizeLabel} 离线模型（预计 ${selectedModelOption.etaZh}，视网速而定），之后自动缓存在本地、无需重复下载。`
                : `First use downloads ${selectedModelOption.sizeLabel} (${selectedModelOption.etaEn} depending on network), then caches locally for instant offline reuse.`}
            </p>

            <div className="aiModelList">
              {BROWSER_WHISPER_MODELS.map((item) => {
                const selected = browserModelId === item.id;
                const itemCached = Boolean(cachedModels[item.id]);
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={running}
                    className={`aiModelCard ${selected ? "isSelected" : ""}`}
                    onClick={() => setBrowserModelId(item.id)}
                  >
                    <div className="aiModelTop">
                      <strong>{isZh ? item.labelZh : item.labelEn}</strong>
                      {itemCached ? (
                        <span className="aiModelSize isReady">
                          <CheckCircle2 size={13} />
                          {isZh ? "已下载" : "Cached"}
                        </span>
                      ) : (
                        <span className="aiModelSize">
                          <Download size={13} />
                          {item.sizeLabel} · {isZh ? item.etaZh : item.etaEn}
                        </span>
                      )}
                    </div>
                    <span className="aiModelDesc">{isZh ? item.descZh : item.descEn}</span>
                  </button>
                );
              })}
            </div>

            <div className="aiFormGrid">
              <label className="aiField">
                <span>{isZh ? "音频语言" : "Audio Language"}</span>
                <select
                  value={language}
                  disabled={running}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {isZh ? l.zh : l.en}
                    </option>
                  ))}
                </select>
              </label>

              <label className="aiField">
                <span>{isZh ? "模型下载源" : "Model Download Source"}</span>
                <select
                  value={mirror}
                  disabled={running}
                  onChange={(e) => setMirror(e.target.value as "global" | "chinaMirror")}
                >
                  <option value="chinaMirror">
                    {isZh ? "HF-Mirror（中国大陆推荐）" : "HF-Mirror (China Mirror)"}
                  </option>
                  <option value="global">Hugging Face (Global)</option>
                </select>
              </label>
            </div>

            <div className="aiAppPromoNote">
              {isZh
                ? "当前模型无法处理复杂语音或较长音频；使用 EchoLine App 可支持更精准、最长 4 小时的语音识别。"
                : "This model cannot handle complex speech or longer audio. Use the EchoLine App for more accurate recognition of up to 4 hours of audio."}
              <div className="aiAppPromoLinks">
                <a
                  href={
                    isZh
                      ? "https://apps.apple.com/cn/app/id6829430618"
                      : "https://apps.apple.com/us/app/id6829430618"
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  App Store (iOS / Mac)
                </a>
                <span>·</span>
                <a
                  href="https://play.google.com/store/apps/details?id=com.ming27.echoline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Google Play (Android)
                </a>
              </div>
            </div>
          </div>
        ) : (
          <div className="aiSectionBody">
            <p className="aiHintText">
              {isZh
                ? "支持 OpenAI / Groq / 硅基流动 / 本地 whisper.cpp / faster-whisper 等任意兼容接口；密钥仅保存在本地浏览器，不经过第三方服务器。"
                : "Connect OpenAI, Groq, SiliconFlow, local whisper.cpp, faster-whisper, or any OpenAI-compatible transcription endpoint."}
            </p>

            <div className="aiPresetRow">
              {API_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={running}
                  className={`aiPresetChip ${baseUrl === preset.baseUrl ? "isSelected" : ""}`}
                  onClick={() => applyPreset(preset)}
                >
                  {isZh ? preset.labelZh : preset.labelEn}
                </button>
              ))}
            </div>

            <div className="aiFormStack">
              <label className="aiField">
                <span>{isZh ? "接口地址 (Base URL)" : "API Base URL"}</span>
                <input
                  type="text"
                  value={baseUrl}
                  disabled={running}
                  placeholder="https://api.openai.com/v1"
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
              </label>

              <div className="aiFormGrid">
                <label className="aiField">
                  <span>{isZh ? "模型名称 (Model)" : "Model Name"}</span>
                  <input
                    type="text"
                    value={model}
                    disabled={running || providerType === "whispercpp"}
                    placeholder={providerType === "whispercpp" ? "(server default)" : "whisper-1"}
                    onChange={(e) => setModel(e.target.value)}
                  />
                </label>

                <label className="aiField">
                  <span>{isZh ? "音频语言" : "Language"}</span>
                  <select
                    value={language}
                    disabled={running}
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

              <label className="aiField">
                <span>
                  {isZh
                    ? `API Key（本地服务可留空${serverHasEnv ? " · 已检测到 .env.local 预设" : ""}）`
                    : `API Key (Optional for local servers${serverHasEnv ? " · .env.local preset detected" : ""})`}
                </span>
                <input
                  type="password"
                  value={apiKey}
                  disabled={running}
                  placeholder={serverHasEnv ? "Using .env.local if blank" : "sk-..."}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </label>
            </div>
          </div>
        )}

        {running && tab === "browser" && isOverFiveMinutes && (
          <div className="aiWarnBox" role="status">
            <AlertTriangle size={15} className="aiWarnIcon" />
            <span>
              {isZh
                ? "当前音频时间较长（超过 5 分钟），网页端可能会耗时更久、识别准确度下降，甚至出现无法生成的情况。"
                : "This audio is over 5 minutes long. In the browser, it may take longer, have lower accuracy, or fail to generate."}
            </span>
          </div>
        )}

        {running && progress && (
          <div className="aiProgressBox">
            <div className="aiProgressRow">
              <Loader2 size={15} className="aiSpin" />
              <span className="aiProgressText">{stageLabel}</span>
              {isDownloadingStage && (
                <span className="aiProgressPct">{Math.max(0, Math.min(100, progress.percent))}%</span>
              )}
            </div>
            <div className="aiProgressTrack">
              <div
                className={`aiProgressFill ${showIndeterminateBar ? "isIndeterminate" : ""}`}
                style={
                  showIndeterminateBar
                    ? undefined
                    : { width: `${Math.max(4, Math.min(100, progress.percent))}%` }
                }
              />
            </div>
          </div>
        )}

        {error && <div className="aiErrorBox">{error}</div>}

        <div className="appDialogActions">
          <button type="button" className="appGhostPill" onClick={handleCancel}>
            {isZh ? "取消" : "Cancel"}
          </button>
          <button
            type="button"
            className="appPrimaryPill"
            disabled={running}
            onClick={() => void handleStart()}
          >
            {primaryButtonLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
