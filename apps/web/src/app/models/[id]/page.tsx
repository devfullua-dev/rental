// Модель: кешований SSR з тегами (model:{id}, availability:{id}:{пункт}) + локальна клієнтська інтерактивність (розрахунок ціни).
import { ModelIdParams } from "@rental/contracts";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { QuoteForm } from "../../../components/quote-form.tsx";
import { cachedAvailability, cachedModel } from "../../../lib/catalog-data.ts";
import { formatDate, formatMoney } from "../../../lib/format.ts";
import { t } from "../../../lib/i18n.ts";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const Calendar = async ({ modelId, locationId }: { modelId: string; locationId: string }) => {
  const a = await cachedAvailability(modelId, locationId);
  const headingId = `calendar-${locationId}`;
  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId}>{t("model.calendar", { zone: a.location.timeZone })}</h3>
      <ul className="calendar">
        {a.days.map((d) => (
          <li key={d.date} className={d.freeUnits === 0 ? "none" : undefined}>
            {t("model.calendarDay", { date: formatDate(d.date), free: d.freeUnits, total: d.totalUnits })}
          </li>
        ))}
      </ul>
    </section>
  );
};

const Model = async ({ params, searchParams }: Props) => {
  const parsed = ModelIdParams.safeParse(await params);
  if (!parsed.success) notFound();
  const model = await cachedModel(parsed.data.id);
  if (!model) notFound();
  const wanted = (await searchParams).locationId;
  const defaultLocationId = model.offers.find((o) => o.location.id === wanted)?.location.id ?? model.offers[0]?.location.id;
  return (
    <article>
      <h1>{model.name}</h1>
      <p>{t(`categories.${model.category}`)}</p>
      <p>{model.description}</p>
      {model.offers.map(({ location, tariff, totalUnits }) => (
        <section key={location.id}>
          <h2>{t("model.tariff", { location: location.name })}</h2>
          <ul>
            <li>{`${t("model.day1")}: ${t("model.perDay", { price: formatMoney(tariff.day1, tariff.currency) })}`}</li>
            <li>{`${t("model.days2to6")}: ${t("model.perDay", { price: formatMoney(tariff.days2to6, tariff.currency) })}`}</li>
            <li>{`${t("model.days7plus")}: ${t("model.perDay", { price: formatMoney(tariff.days7plus, tariff.currency) })}`}</li>
            <li>{t("model.weekend", { percent: tariff.weekendPercent - 100 })}</li>
            <li>{t("model.deposit", { price: formatMoney(tariff.deposit, tariff.currency) })}</li>
            <li>{t("model.lateFee", { price: formatMoney(tariff.lateFeePerHour, tariff.currency) })}</li>
            <li>{t("model.maintenance", { minutes: tariff.maintenanceMinutes })}</li>
            <li>{t("catalog.units", { total: totalUnits })}</li>
          </ul>
          <Calendar modelId={model.id} locationId={location.id} />
        </section>
      ))}
      {defaultLocationId ? (
        <section>
          <h2>{t("model.quoteTitle")}</h2>
          <QuoteForm target={{ kind: "model", modelId: model.id }} locations={model.offers.map((o) => o.location)} defaultLocationId={defaultLocationId} />
        </section>
      ) : null}
    </article>
  );
};

export default function ModelPage(props: Props) {
  return (
    <Suspense fallback={<p>{t("app.loading")}</p>}>
      <Model {...props} />
    </Suspense>
  );
}
