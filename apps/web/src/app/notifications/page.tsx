// Журнал уведомлень — динамічний SSR. Текст за видом уведомлення з uk.json.
import { ROUTES } from "@rental/contracts";
import { Suspense } from "react";
import { api } from "../../lib/api.ts";
import { formatLocal, formatMoney } from "../../lib/format.ts";
import { t } from "../../lib/i18n.ts";

const Journal = async () => {
  const r = await api(ROUTES.notifications);
  if (!r.ok) return <p role="alert">{t(`problems.${r.problem.status === 401 ? "unauthenticated" : "internal"}`)}</p>;
  if (r.data.items.length === 0) return <p>{t("notifications.empty")}</p>;
  return (
    <ul>
      {r.data.items.map((n) => (
        <li key={n.id}>
          <time dateTime={n.createdAt}>{formatLocal(n.createdAtLocal)}</time>
          {` — ${t(`notifications.kinds.${n.kind}`)}`}
          {n.money ? ` · ${t("notifications.amount", { price: formatMoney(n.money.amountMinor, n.money.currency) })}` : null}
        </li>
      ))}
    </ul>
  );
};

export default function NotificationsPage() {
  return (
    <>
      <h1>{t("notifications.title")}</h1>
      <Suspense fallback={<p>{t("app.loading")}</p>}>
        <Journal />
      </Suspense>
    </>
  );
}
