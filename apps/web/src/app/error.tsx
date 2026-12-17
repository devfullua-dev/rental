"use client";
import { t } from "../lib/i18n.ts";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <div role="alert">
      <p>{t("app.error")}</p>
      <button type="button" onClick={reset}>
        {t("app.retry")}
      </button>
    </div>
  );
}
