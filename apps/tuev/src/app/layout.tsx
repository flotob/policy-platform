import type { Metadata } from "next";
import { IBM_Plex_Sans, Newsreader } from "next/font/google";
import type { ReactNode } from "react";

import "./globals.css";

const display = Newsreader({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-display", display: "swap" });
const text = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-text", display: "swap" });

export const metadata: Metadata = {
  title: "Gesetze durchleuchtet",
  description: "Was ein Gesetzentwurf behauptet, womit er es belegt, wer widerspricht und was davon im Gesetz ankommt — aus den amtlichen Dokumenten.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de" className={`${display.variable} ${text.variable}`}>
      <body>{children}</body>
    </html>
  );
}
