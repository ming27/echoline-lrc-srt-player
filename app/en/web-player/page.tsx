import type { Metadata } from "next";
import { AppStyleWebPlayer } from "@/components/AppStyleWebPlayer";

export const metadata: Metadata = {
  title: "Free Online LRC & SRT Audio Player – Synced Subtitles & Timestamp Editor | EchoLine",
  description:
    "Play local MP3, WAV, or M4A audio with synced .lrc lyrics and .srt subtitles right in your browser. 100% local privacy, 1-5x sentence loop, manual timestamp editor, and instant export to LRC, SRT, or TXT.",
  keywords: [
    "LRC Player",
    "Online LRC Player",
    "SRT Audio Player",
    "MP3 Player with SRT Subtitles",
    "Synced Lyrics Player",
    "LRC Editor Online",
    "Sentence Loop Audio Player",
    "Shadowing Player",
    "EchoLine"
  ],
  alternates: {
    canonical: "/en/web-player",
    languages: {
      en: "/en/web-player",
      "zh-CN": "/web-player",
      "x-default": "/en/web-player"
    }
  },
  openGraph: {
    title: "Free Online LRC & SRT Audio Player | EchoLine Web",
    description:
      "Sync local audio with LRC & SRT subtitles in your browser, loop sentences, fine-tune timestamps manually, and export LRC, SRT, or plain text.",
    url: "https://echoline.ming27.com/en/web-player",
    siteName: "EchoLine",
    locale: "en_US",
    type: "website",
    images: [{ url: "https://echoline.ming27.com/assets/hero-player-en.png", width: 1200, height: 675 }]
  }
};

export default function EnWebPlayerPage() {
  return <AppStyleWebPlayer initialLang="en" />;
}
