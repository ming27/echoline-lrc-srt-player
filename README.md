# EchoLine Web — Open-Source Local LRC / SRT / VTT Subtitle Player with Offline TinyASR & Whisper

[![License: Personal Non-Commercial](https://img.shields.io/badge/License-Personal%20Non--Commercial-red.svg)](./LICENSE)
[![Node.js 24 LTS](https://img.shields.io/badge/Node.js-24%20LTS-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Docker Ready](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](./Dockerfile)

English | [简体中文](./README_zh.md)

**EchoLine Web** is an open-source, **100% local browser LRC / SRT / VTT subtitle audio player** and offline speech-to-subtitle studio powered by **TinyASR (WebAssembly)** and **Whisper**. Load local audio and subtitle files directly in your browser without uploading a single byte of media—generate synced subtitles line-by-line offline, align existing transcripts, or self-host on your own machine with one command.

- **Try Hosted Web Player & TinyASR Demo (EN)**: https://echoline.ming27.com/en/web-player
- **在线体验网页版 & TinyASR 离线转字幕 (中文)**: https://echoline.ming27.com/web-player
- **Official Website**: https://echoline.ming27.com/
- **Native Apps (Offline TinyASR & Whisper AI)**: [App Store (iPhone / iPad / Mac)](https://apps.apple.com/app/id6829430618) · [Google Play (Android)](https://play.google.com/store/apps/details?id=com.ming27.echoline)

### Demo Video

https://github.com/user-attachments/assets/3da9b227-f84b-4f0f-a8d0-edf26de1f431

![EchoLine Web Player Preview](https://echoline.ming27.com/assets/hero-player-en.png)

### Free Online LRC & SRT Subtitle Tools (No Install, 100% Local)

| Tool | What It Does |
| --- | --- |
| [**Free Online LRC Editor**](https://echoline.ming27.com/lrc-editor) | Sync lyrics with MP3/WAV audio in real time, shift timestamps (`±ms`), and export clean `.lrc` files |
| [**Free Online LRC Player**](https://echoline.ming27.com/lrc-player) | Play local MP3/M4A audio with synced `.lrc` lyrics, sentence A-B loop, and speed control |
| [**Free Online SRT Editor**](https://echoline.ming27.com/srt-editor) | Edit `.srt` cue text and start/end timings while listening to audio, then export standard SubRip `.srt` |
| [**Free Online SRT Audio Player**](https://echoline.ming27.com/srt-player) | Pair local audio directly with `.srt` subtitles for podcast shadowing and blind listening |
| [**Free Online VTT Audio Player**](https://echoline.ming27.com/vtt-player) | Play local MP3/M4A audio with synced WebVTT (`.vtt`) captions & multi-subtitle track switching |
| [**Free Online VTT Editor**](https://echoline.ming27.com/vtt-editor) | Edit WebVTT (`.vtt`) cue text and `HH:MM:SS.mmm` timestamps locally while listening |
| [**Offline Audio to SRT Generator (TinyASR / Whisper)**](https://echoline.ming27.com/audio-to-srt) | Convert local MP3/M4A/WAV podcasts to `.srt` subtitles offline with TinyASR WASM or Whisper AI (zero upload) |
| [**Offline Audio to LRC Generator (TinyASR / Whisper)**](https://echoline.ming27.com/audio-to-lrc) | Generate synced `[mm:ss.xxx]` `.lrc` lyrics and transcripts from local audio offline |
| [**LRC to SRT Converter Online**](https://echoline.ming27.com/lrc-to-srt) | Instant browser-local `.lrc` → `.srt` conversion with millisecond timing shift (zero upload) |
| [**SRT to LRC Converter Online**](https://echoline.ming27.com/srt-to-lrc) | Instant browser-local `.srt` → `[mm:ss.xx]` `.lrc` conversion for music & language players |
| [**Bilingual Subtitle Translator**](https://echoline.ming27.com/subtitle-translator) | Interactive SRT & LRC translation with tap-to-lookup vocabulary and bilingual playback |

---

## One-Click Local Deployment

Requirements: **Node.js 24 or later** (24 LTS recommended), or **Docker**. No database, no API keys required.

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

- **100% Local & Private Media Playback**: Supports `MP3`, `M4A`, `WAV`, `AAC`, `FLAC`, `OGG` paired with `.lrc`, `.srt`, and `.vtt` (WebVTT) subtitles. Audio and subtitles never leave your browser and are cached locally in IndexedDB for instant session resume.
- **Drag & Drop + Folder Auto-Matching + Multi-Subtitle Switching**: Drop individual files or import an entire folder to automatically pair audio tracks with `.lrc`, `.srt`, or `.vtt` subtitles—attach multiple subtitle files to one audio and switch tracks anytime with the right-side translucent switcher.
- **Click-to-Seek & Sentence Looping (`1–5×` + Custom)**:
  - Tap any subtitle line to seek immediately to that sentence.
  - Tap the sentence loop icon to cycle `1× → 2× → 3× → 4× → 5× → Off`.
  - Long-press (or right-click) the loop button to customize repeat counts (`1–99`) and pause intervals (`0–30s`) for shadowing out loud.
- **Live Subtitle & Timestamp Editor**:
  - Edit subtitle text inline and re-sync drifted LRC/SRT/VTT timestamps while listening.
  - Export updated subtitles as `.lrc`, `.srt`, `.vtt`, or clean plain text `.txt`.
- **Offline AI Subtitle Generation (Dual Engine: TinyASR WASM + Whisper) & Forced Alignment**:
  - **TinyASR (WebAssembly, ~30 MB per language)**: Ultra-lightweight, fast offline ASR running 100% in your browser via WebAssembly with CacheStorage caching, automatic language detection, and **real-time line-by-line / typewriter streaming** right inside the subtitle view.
  - **Whisper Base (WebGPU / WebAssembly)**: Built-in quantized Whisper model cached locally in browser storage for side-by-side comparison and broad multilingual coverage.
  - **Text Calibration / Forced Alignment**: Keep your existing transcript text and re-calibrate its timestamps against the audio offline.
- **Full-Subtitle Bilingual Translation & Word Lookup**:
  - Translate an entire `.lrc` / `.srt` / `.vtt` track into translated-only or bilingual subtitles, or select any word/phrase for instant lookup & audio pronunciation with local disk + browser caching.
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

- [Download on the App Store (iPhone / iPad / Mac)](https://apps.apple.com/app/id6829430618)
- [Get it on Google Play (Android)](https://play.google.com/store/apps/details?id=com.ming27.echoline)

> Note: This repository contains the open-source **Web Player** only. The native iOS, macOS, and Android apps are proprietary and not part of this repository.

---

## License

This repository is **source-available** and licensed under the **EchoLine Web Personal Non-Commercial Local Use License (All Rights Reserved)** — see [`LICENSE`](./LICENSE) and [`NOTICE`](./NOTICE) for full terms.

- **Allowed:** Individual, non-commercial local study and personal use on your own device only.
- **Prohibited:** Public/shared website deployment or hosting, any commercial use, and selling or reselling to others without prior written permission (`support@mail.ming27.com`).
- The `EchoLine` / `回声笺` trademarks and app logo remain the exclusive property of Mingtao Lyu.
