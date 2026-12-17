import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Header } from "../components/header.tsx";
import { t } from "../lib/i18n.ts";
import "./globals.css";

export const metadata: Metadata = { title: t("app.title") };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="uk">
      <body>
        <Header />
        <main>{children}</main>
      </body>
    </html>
  );
}
