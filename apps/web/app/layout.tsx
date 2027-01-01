import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { applyStoredTheme } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "Flight tracker",
  description: "Live aircraft on a 3D globe.",
};

export const viewport: Viewport = { colorScheme: "light dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The script adds `data-theme`, which the server can't know about.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: our own text, and it has to run before the first paint */}
        <script dangerouslySetInnerHTML={{ __html: applyStoredTheme }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
