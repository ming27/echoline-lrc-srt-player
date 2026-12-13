# EchoLine Web（声线网页版）— 开源本地 LRC / SRT 字幕音频播放器

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](./LICENSE)
[![Node.js 24 LTS](https://img.shields.io/badge/Node.js-24%20LTS-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Docker Ready](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](./Dockerfile)

[English](./README.md) | 简体中文

**EchoLine Web** 是一款开源的 **100% 浏览器本地运行 LRC / SRT 字幕音频播放器** 与外语影子跟读工作台（基于 Next.js & React）。音频与字幕文件全程留在本地浏览器，不上传服务器，支持一条命令一键部署到自己的电脑本地运行。

- **免费在线网页版 (中文)**: https://echoline.ming27.com/web-player
- **Free Web Player (EN)**: https://echoline.ming27.com/en/web-player
- **官方网站**: https://echoline.ming27.com/
- **原生客户端（内置离线 Whisper AI 生成字幕）**: [App Store（iOS / macOS）](https://apps.apple.com/cn/app/%E5%A3%B0%E7%BA%BF-echoline-ai%E5%AD%97%E5%B9%95%E4%B8%8E%E5%BD%B1%E5%AD%90%E8%B7%9F%E8%AF%BB/id6829430618) · [Google Play（Android）](https://play.google.com/store/apps/details?id=com.ming27.echoline)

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

- **100% 本地播放，隐私安全**：支持 `MP3`、`M4A`、`WAV`、`AAC`、`FLAC`、`OGG` 音频与 `.lrc` / 多行 `.srt` 字幕，所有文件仅保存在本地浏览器 IndexedDB 中，刷新页面自动恢复播放列表和进度。
- **拖拽导入与文件夹自动配对**：支持拖入单文件或整个文件夹，自动按文件名匹配同名 `.lrc` / `.srt` 字幕。
- **点击字幕秒跳 + 单句循环（`1–5` 遍与自定义间隔）**：
  - 点击任意一句字幕即刻跳转到对应时间点；
  - 点击循环按钮依次切换 `1 → 2 → 3 → 4 → 5 → 关闭`；
  - 长按（或右键）循环按钮可自定义循环次数（`1–99`）与跟读停顿间隔（`0–30 秒`）。
- **在线字幕编辑与时间戳打点导出**：
  - 边听边改字幕文案与时间轴，支持 LRC 实时打点与 SRT 起止时间校准；
  - 一键导出 `.lrc`、`.srt` 或纯文本 `.txt`。
- **字幕划词翻译与真人发音（完全独立运行）**：
  - 选中字幕中的单词或短语自动翻译为浏览器语言，支持真人读音及本地磁盘 + 浏览器持久化缓存（完全通过你本机的 Next.js 进程直连公开词典/发音接口，无需依赖任何第三方中转服务器）。
- **AI 生成同步字幕（浏览器离线轻量 Whisper + 兼容 AI 接口）**：
  - **浏览器离线轻量 Whisper**：内置 `Whisper Tiny (~40 MB)` 与 `Whisper Base (~75 MB)`，基于 WebGPU / WebAssembly 直接在浏览器本地推理并缓存模型，支持切换 Hugging Face 与 HF-Mirror（中国大陆镜像），断网可用。
  - **兼容外部与本地 AI 接口**：内置一键预设，支持 **OpenAI Whisper**、**Groq（`whisper-large-v3-turbo`）**、**硅基流动 SiliconFlow**、本地 **`faster-whisper` / Speaches** 及本地 **`whisper.cpp server`**，可在弹窗内或 `.env.local` 自由配置。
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

- [App Store 下载（iOS / iPadOS / macOS）](https://apps.apple.com/cn/app/%E5%A3%B0%E7%BA%BF-echoline-ai%E5%AD%97%E5%B9%95%E4%B8%8E%E5%BD%B1%E5%AD%90%E8%B7%9F%E8%AF%BB/id6829430618)
- [Google Play 下载（Android）](https://play.google.com/store/apps/details?id=com.ming27.echoline)

> 说明：本仓库仅包含 **EchoLine Web 网页版播放器** 开源源码；iOS / macOS / Android 原生客户端为独立闭源软件，不包含在本仓库中。

---

## 开源协议（AGPL-3.0）

本项目采用 **GNU Affero General Public License v3.0（AGPL-3.0）** 开源协议，详见 [`LICENSE`](./LICENSE) 与 [`NOTICE`](./NOTICE)：

- 欢迎个人自由下载、本地一键部署、学习研究与二次开发；
- 如果你修改了源码并将其部署为公开网络服务提供给他人使用，AGPL-3.0 要求你必须以相同的 AGPL-3.0 协议公开修改后的完整源码；
- “EchoLine / 声线” 商标及应用图标版权归作者所有。
