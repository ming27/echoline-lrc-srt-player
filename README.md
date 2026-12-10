# EchoLine Web — Open-Source Local LRC & SRT Subtitle Audio Player

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](./LICENSE)
[![Node.js 18+](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Docker Ready](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](./Dockerfile)

English | [简体中文](./README_zh.md)

**EchoLine Web** is an open-source, **100% local browser LRC & SRT subtitle audio player** and language shadowing studio built with Next.js & React. Load local audio and subtitle files directly in your browser without uploading a single byte of media—or self-host it on your own machine with one command.

- **Try Hosted Web Player (EN)**: https://echoline.ming27.com/en/web-player
- **在线体验网页版 (中文)**: https://echoline.ming27.com/web-player
- **Official Website**: https://echoline.ming27.com/
- **Native Apps (Offline Whisper AI)**: [App Store (iOS / macOS)](https://apps.apple.com/cn/app/%E5%A3%B0%E7%BA%BF-echoline-ai%E5%AD%97%E5%B9%95%E4%B8%8E%E5%BD%B1%E5%AD%90%E8%B7%9F%E8%AF%BB/id6829430618) · [Google Play (Android)](https://play.google.com/store/apps/details?id=com.ming27.echoline)

---

## One-Click Local Deployment

Requirements: **Node.js 18+** (or **Docker**). No database, no API keys required.

### macOS / Linux (One Command)

```bash
git clone https://github.com/ming27/echoline-lrc-srt-player.git && cd echoline-lrc-srt-player && ./scripts/start.sh
```

Custom port or rebuild:

```bash
PORT=8080 ./scripts/start.sh
./scripts/start.sh --rebuild
```

### Windows (PowerShell)

```powershell
git clone https://github.com/ming27/echoline-lrc-srt-player.git; cd echoline-lrc-srt-player; .\scripts\start.ps1
```

Custom port:

```powershell
.\scripts\start.ps1 -Port 8080
```

### Docker Compose

```bash
git clone https://github.com/ming27/echoline-lrc-srt-player.git && cd echoline-lrc-srt-player && docker compose up -d
```

Then open **http://localhost:3000** in your browser.

---

## Key Features

- **100% Local & Private Media Playback**: Supports `MP3`, `M4A`, `WAV`, `AAC`, `FLAC`, `OGG` paired with `.lrc` and multi-line `.srt` subtitles. Audio and subtitles never leave your browser and are cached locally in IndexedDB for instant session resume.
- **Drag & Drop + Folder Auto-Matching**: Drop individual files or import an entire folder to automatically pair audio tracks with same-name `.lrc` or `.srt` files.
- **Click-to-Seek & Sentence Looping (`1–5×` + Custom)**:
  - Tap any subtitle line to seek immediately to that sentence.
  - Tap the sentence loop icon to cycle `1× → 2× → 3× → 4× → 5× → Off`.
  - Long-press (or right-click) the loop button to customize repeat counts (`1–99`) and pause intervals (`0–30s`) for shadowing out loud.
- **Live Subtitle & Timestamp Editor**:
  - Edit subtitle text inline and re-sync drifted LRC/SRT timestamps while listening.
  - Export updated subtitles as `.lrc`, `.srt`, or clean plain text `.txt`.
- **Click-to-Translate & Pronunciation Popover**:
  - Select any word or phrase inside subtitles to translate into your browser's language with studio audio pronunciation and local disk + browser caching (runs directly via your own local Next.js server—zero dependency on EchoLine's cloud).
- **AI Subtitle Generation (Browser Offline Whisper + Compatible AI APIs)**:
  - **Built-in Lightweight Offline Whisper**: Run quantized `Whisper Tiny (~40 MB)` or `Whisper Base (~75 MB)` directly in your browser via WebGPU / WebAssembly (cached locally in browser storage; supports Hugging Face & HF-Mirror).
  - **Compatible AI Transcription APIs**: Connect **OpenAI Whisper**, **Groq (`whisper-large-v3-turbo`)**, **SiliconFlow**, local **`faster-whisper-server` / Speaches**, or local **`whisper.cpp` server** via UI settings or `.env.local`.
- **Responsive Desktop & Mobile UI**: Full studio layout on desktop, distraction-free player on mobile screens, with English & Simplified Chinese UI toggle.

---

## Configuration (Optional)

Copy `.env.example` to `.env.local` if you want to customize ports, cache paths, or a default AI transcription endpoint:

```bash
cp .env.example .env.local
```

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Local HTTP port |
| `TRANSLATE_CACHE_FILE` | `./.cache/translate-cache.json` | Local disk cache for word lookups |
| `SPEAK_CACHE_DIR` | `./.cache/speak-cache` | Local disk cache for pronunciation audio |
| `MYMEMORY_EMAIL` | _(empty)_ | Optional email for higher MyMemory public fallback quota |
| `AI_TRANSCRIBE_PROVIDER` | `openai` | `openai` (OpenAI-compatible `/v1/audio/transcriptions`) or `whispercpp` (`/inference`) |
| `AI_TRANSCRIBE_BASE_URL` | _(empty)_ | Optional server-side default AI transcription endpoint |
| `AI_TRANSCRIBE_API_KEY` | _(empty)_ | Optional server-side API key (kept on server, never exposed to browser) |
| `AI_TRANSCRIBE_MODEL` | `whisper-1` | Default transcription model name |

---

## Native Apps (iOS, macOS & Android)

Need to generate synced `.lrc` / `.srt` subtitles from raw audio or videos without existing transcripts? The native **EchoLine** apps include **on-device Whisper AI speech recognition** completely offline with no per-minute cloud fees:

- [Download on the App Store (iOS / iPadOS / macOS)](https://apps.apple.com/cn/app/%E5%A3%B0%E7%BA%BF-echoline-ai%E5%AD%97%E5%B9%95%E4%B8%8E%E5%BD%B1%E5%AD%90%E8%B7%9F%E8%AF%BB/id6829430618)
- [Get it on Google Play (Android)](https://play.google.com/store/apps/details?id=com.ming27.echoline)

> Note: This repository contains the open-source **Web Player** only. The native iOS, macOS, and Android apps are proprietary and not part of this repository.

---

## License

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [`LICENSE`](./LICENSE) and [`NOTICE`](./NOTICE) for details.

- You are free to download, self-host, study, and modify EchoLine Web.
- If you host a modified version over a network for others to use, AGPL-3.0 requires you to release your modified source code under AGPL-3.0 as well.
- The `EchoLine` / `声线` trademarks and app logo remain the property of Mingtao Lyu.
