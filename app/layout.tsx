import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "EchoLine Web — Local LRC & SRT Subtitle Audio Player",
    template: "%s"
  },
  description:
    "Open-source 100% local browser LRC & SRT subtitle audio player with sentence looping (1-5x & custom intervals), live timestamp editing, export (LRC/SRT/TXT), and click-to-translate.",
  keywords: [
    "EchoLine",
    "LRC Player",
    "SRT Player",
    "Web LRC Player",
    "Shadowing Player",
    "Subtitle Audio Player",
    "LRC 播放器",
    "SRT 字幕播放器",
    "影子跟读",
    "逐句复读"
  ],
  icons: {
    icon: "/assets/app-icon.png"
  }
};

export default function RootLayout({
  children
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
