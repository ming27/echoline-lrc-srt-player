# EchoLine Web（回声笺网页版）— 开源本地 LRC / SRT / VTT 字幕播放器（内置离线 TinyASR & Whisper）

[![License: Personal Non-Commercial](https://img.shields.io/badge/License-Personal%20Non--Commercial-red.svg)](./LICENSE)
[![Node.js 24 LTS](https://img.shields.io/badge/Node.js-24%20LTS-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Docker Ready](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](./Dockerfile)

[English](./README.md) | 简体中文

**EchoLine Web** 是一款开源的 **100% 浏览器本地运行 LRC / SRT / VTT 字幕音频播放器** 与离线语音转字幕工作台，内置 **TinyASR（WebAssembly）** 与 **Whisper** 双离线引擎。音频与字幕全程留在本地浏览器、不上传服务器，支持浏览器内逐行逐字实时生成字幕、文本时间轴校验对齐与整份双语翻译，也支持一条命令一键部署到本机运行。

- **免费在线体验 & TinyASR 浏览器离线转字幕 (中文)**: https://echoline.ming27.com/web-player
- **Free Web Player & TinyASR Demo (EN)**: https://echoline.ming27.com/en/web-player
- **官方网站**: https://echoline.ming27.com/
- **原生客户端（内置离线 AI 生成字幕）**: [App Store（iOS / macOS）](https://apps.apple.com/cn/app/id6829430618) · [Google Play（Android）](https://play.google.com/store/apps/details?id=com.ming27.echoline)

### 演示视频

https://github.com/user-attachments/assets/aed9e955-8bc5-4149-a4c5-12a6eaf7fad7

![EchoLine 回声笺播放器预览](https://echoline.ming27.com/assets/hero-player.png)

### 免费在线 LRC / SRT 字幕工具箱（免安装、纯本地运行）

| 在线工具 | 核心功能 |
| --- | --- |
| [**在线 LRC 编辑器 (Online LRC Editor)**](https://echoline.ming27.com/lrc-editor) | 导入本地 MP3/WAV 边听边打点同步歌词，支持整体毫秒级偏移与导出标准 `.lrc` |
| [**在线 LRC 播放器 (Online LRC Player)**](https://echoline.ming27.com/lrc-player) | 本地音频外挂 `.lrc` 歌词同步滚屏、单句循环复读与倍速精听 |
| [**在线 SRT 编辑器 (Online SRT Editor)**](https://echoline.ming27.com/srt-editor) | 边听音频边精修 `.srt` 字幕文案与起止时间戳，一键导出干净 `.srt` |
| [**在线 SRT 音频播放器 (Online SRT Player)**](https://echoline.ming27.com/srt-player) | 无需转视频，直接给本地播客/音频挂载 `.srt` 字幕进行盲听与影子跟读 |
| [**在线 VTT 音频播放器 (Online VTT Player)**](https://echoline.ming27.com/vtt-player) | 本地音频挂载 WebVTT (`.vtt`) 字幕同步播放，支持多字幕轨道一键切换 |
| [**在线 VTT 编辑器 (Online VTT Editor)**](https://echoline.ming27.com/vtt-editor) | 边听边改 WebVTT (`.vtt`) 字幕文案与 `HH:MM:SS.mmm` 时间轴 |
| [**离线音频转 SRT（TinyASR / Whisper）**](https://echoline.ming27.com/audio-to-srt) | 本地离线 TinyASR WASM / Whisper AI 将 MP3/M4A 播客直接转为标准 `.srt` 字幕（不上传文件） |
| [**离线音频转 LRC（TinyASR / Whisper）**](https://echoline.ming27.com/audio-to-lrc) | 本地离线将音频生成同步 `[mm:ss.xxx]` `.lrc` 歌词与精听字幕 |
| [**LRC 转 SRT 在线转换器 (LRC to SRT)**](https://echoline.ming27.com/lrc-to-srt) | 纯浏览器本地 `.lrc` 转 `.srt`，支持毫秒偏移调整，文件不上传服务器 |
| [**SRT 转 LRC 在线转换器 (SRT to LRC)**](https://echoline.ming27.com/srt-to-lrc) | 将影视/播客 `.srt` 字幕秒转为音乐播放器与精听 App 兼容的 `.lrc` |
| [**在线双语字幕翻译 (Subtitle Translator)**](https://echoline.ming27.com/subtitle-translator) | 支持 SRT / LRC 字幕划词查词、发音与双语对照精听 |

---

## 一键本地部署

环境要求：**Node.js 24 或更新版本**（建议使用 24 LTS），或使用 **Docker**，无需数据库，无需配置任何 API Key，下载即用。

### macOS / Linux（一条命令一键启动）

```bash
git clone https://github.com/ming27/echoline-lrc-srt-player.git && cd echoline-lrc-srt-player && ./scripts/start.sh
```

自定义端口或强制重新构建：

```bash
PORT=8080 ./scripts/start.sh
./scripts/start.sh --rebuild
```

### Windows（PowerShell 一键启动）

```powershell
git clone https://github.com/ming27/echoline-lrc-srt-player.git; cd echoline-lrc-srt-player; .\scripts\start.ps1
```

自定义端口：

```powershell
.\scripts\start.ps1 -Port 8080
```

### Docker 一键部署

```bash
git clone https://github.com/ming27/echoline-lrc-srt-player.git && cd echoline-lrc-srt-player && docker compose up -d
```

启动完成后浏览器打开 **http://localhost:3000** 即可使用。

---

## 核心功能

- **100% 本地播放，隐私安全**：支持 `MP3`、`M4A`、`WAV`、`AAC`、`FLAC`、`OGG` 音频与 `.lrc` / `.srt` / `.vtt`（WebVTT）字幕，所有文件仅保存在本地浏览器 IndexedDB 中，刷新页面自动恢复播放列表和进度。
- **拖拽导入、文件夹自动配对与多字幕切换**：支持拖入单文件或整个文件夹，自动按文件名匹配 `.lrc` / `.srt` / `.vtt` 字幕；支持为同一音频加载多份字幕，并在字幕区右侧点击半透明按钮随时切换。
- **点击字幕秒跳 + 单句循环（`1–5` 遍与自定义间隔）**：
  - 点击任意一句字幕即刻跳转到对应时间点；
  - 点击循环按钮依次切换 `1 → 2 → 3 → 4 → 5 → 关闭`；
  - 长按（或右键）循环按钮可自定义循环次数（`1–99`）与跟读停顿间隔（`0–30 秒`）。
- **在线字幕编辑与时间戳打点导出**：
  - 边听边改字幕文案与时间轴，支持 LRC 实时打点与 SRT / VTT 起止时间校准；
  - 一键导出 `.lrc`、`.srt`、`.vtt` 或纯文本 `.txt`。
- **浏览器离线 AI 生成字幕（TinyASR WASM + Whisper 双引擎）与文本校验对齐**：
  - **TinyASR（WebAssembly，单语种仅约 30 MB）**：超轻量高速离线语音识别引擎，100% 运行在本地浏览器并支持 CacheStorage 缓存、自动语言检测，以及在播放界面中**逐行逐字流式实时显示字幕**。
  - **Whisper Base（WebGPU / WebAssembly）**：内置量化 Whisper 模型并本地缓存，方便与 TinyASR 对比识别效果并覆盖更多语种。
  - **文本校验对齐**：保留已有字幕原文，使用本地离线模型重新校准每句时间戳。
- **整份字幕双语翻译与划词查词发音**：
  - 支持一键将整份 `.lrc` / `.srt` / `.vtt` 字幕翻译为译文或双语字幕，也支持选中任意单词/短语即时查词与真人读音（带本地磁盘 + 浏览器持久化缓存）。
- **桌面 / 移动端自适应**：桌面端带完整功能展示，手机浏览器打开自动进入纯净全屏播放器，支持中英文一键切换。

---

## 可选环境变量配置

如需自定义端口、缓存目录或默认 AI 转写接口，可复制 `.env.example` 为 `.env.local`：

```bash
cp .env.example .env.local
```

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 本地服务监听端口 |
| `TRANSLATE_CACHE_FILE` | `./.cache/translate-cache.json` | 划词翻译本地磁盘缓存文件 |
| `SPEAK_CACHE_DIR` | `./.cache/speak-cache` | 单词读音本地磁盘缓存目录 |
| `MYMEMORY_EMAIL` | _（留空）_ | 可选，填写后可提升 MyMemory 公共兜底翻译接口免费额度 |
| `AI_TRANSCRIBE_PROVIDER` | `openai` | `openai`（兼容 `/v1/audio/transcriptions`）或 `whispercpp`（`/inference`） |
| `AI_TRANSCRIBE_BASE_URL` | _（留空）_ | 可选，服务端默认 AI 语音转写接口地址 |
| `AI_TRANSCRIBE_API_KEY` | _（留空）_ | 可选，服务端默认 API Key（不会下发到前端浏览器） |
| `AI_TRANSCRIBE_MODEL` | `whisper-1` | 默认转写模型名称 |

---

## 原生客户端（iOS / macOS / Android）

如果手头只有纯音频或视频、没有现成字幕，EchoLine 原生客户端内置 **本地离线 Whisper AI 语音转字幕**，不联网即可生成高精度 `.lrc` / `.srt` 字幕，无按分钟计费压力：

- [App Store 下载（iOS / iPadOS / macOS）](https://apps.apple.com/cn/app/id6829430618)
- [Google Play 下载（Android）](https://play.google.com/store/apps/details?id=com.ming27.echoline)

> 说明：本仓库仅包含 **EchoLine Web 网页版播放器** 开源源码；iOS / macOS / Android 原生客户端为独立闭源软件，不包含在本仓库中。

---

## 许可协议（仅限个人本地非商业自用）

本仓库为**源码可见（Source-Available）**项目，采用 **EchoLine Web 个人本地非商业使用许可协议（保留所有权利）**，详见 [`LICENSE`](./LICENSE) 与 [`NOTICE`](./NOTICE)：

- **允许**：仅限个人在自己的本地设备上下载、编译与运行，用于个人学习与非商业自用；
- **严禁**：未经作者书面授权（`support@mail.ming27.com`），**严禁公开部署/托管为网站或网络服务供他人使用，严禁任何形式的商业使用或售卖/转售给他人**；
- “EchoLine / 回声笺” 商标及应用图标版权归作者所有。
