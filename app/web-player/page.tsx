import type { Metadata } from "next";
import { AppStyleWebPlayer } from "@/components/AppStyleWebPlayer";

export const metadata: Metadata = {
  title: "EchoLine Web LRC / SRT 字幕播放器 – 免费本地音频同步、微调与导出",
  description:
    "免费在线 LRC / SRT 字幕音频播放器，无需上传服务器。在浏览器直接加载本地 MP3 音频与 LRC/SRT 字幕，支持逐句同步高亮、1-5 次单句循环、手动字幕与时间戳微调及导出 LRC/SRT/纯文本。",
  keywords: [
    "LRC 播放器",
    "在线 LRC 播放器",
    "SRT 字幕播放器",
    "本地音频配字幕播放器",
    "MP3 挂载 SRT 字幕",
    "LRC 时间轴调整",
    "逐句循环复读",
    "EchoLine 回声笺",
    "LRC Player",
    "SRT Audio Player"
  ],
  alternates: {
    canonical: "/web-player",
    languages: {
      "zh-CN": "/web-player",
      en: "/en/web-player",
      "x-default": "/en/web-player"
    }
  },
  openGraph: {
    title: "EchoLine Web LRC / SRT 字幕播放器 – 免费在线同步与字幕编辑",
    description:
      "浏览器本地运行的 LRC / SRT 字幕音频播放器：支持逐句点击跳转、单句循环、手动调整时间戳，一键导出 LRC / SRT / TXT。",
    url: "https://echoline.ming27.com/web-player",
    siteName: "EchoLine",
    locale: "zh_CN",
    type: "website",
    images: [{ url: "https://echoline.ming27.com/assets/hero-player-zh.png", width: 1200, height: 675 }]
  }
};

export default function WebPlayerPage() {
  return <AppStyleWebPlayer initialLang="zh" />;
}
