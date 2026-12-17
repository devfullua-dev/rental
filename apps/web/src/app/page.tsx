// Каталог: SSR з кешованими даними без дат (unstable_cache з тегом) + динамічні searchParams (фільтри в URL).
import { Category, type CatalogResponse, ROUTES } from "@rental/contracts";
import Link from "next/link";
import { SelectField, TextField } from "../components/field.tsx";
import { api } from "../lib/api.ts";
import { cachedCatalog } from "../lib/catalog-data.ts";
import { validFilters } from "../lib/catalog-filters.ts";
import type { FieldErrorMap } from "../lib/form-data.ts";
import { formatMoney } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const FILTER_KEYS = ["locationId", "category", "from", "to"] as const;

const pickFilters = (raw: Record<string, string | string[] | undefined>) =>
  Object.fromEntries(FILTER_KEYS.flatMap((k) => (typeof raw[k] === "string" && raw[k] !== "" ? [[k, raw[k]]] : [])));

const Filters = ({ data, values, errors }: { data: CatalogResponse; values: Record<string, string>; errors: FieldErrorMap }) => (
  // GET-форма: фільтри зберігаються в URL і працюють без JavaScript.
  // key: після «Скинути фільтри» (клієнтська навігація) форма перемонтовується й показує значення з URL, а не старі.
  <form key={JSON.stringify(values)} method="get" action="/" className="inline-form" aria-label={t("catalog.filters")}>
    <SelectField form="filters" name="locationId" label={t("catalog.location")} defaultValue={values.locationId ?? ""} error={errors.locationId}
      options={[{ value: "", label: t("catalog.anyLocation") }, ...data.locations.map((l) => ({ value: l.id, label: l.name }))]} />
    <SelectField form="filters" name="category" label={t("catalog.category")} defaultValue={values.category ?? ""} error={errors.category}
      options={[{ value: "", label: t("catalog.anyCategory") }, ...Category.options.map((c) => ({ value: c, label: t(`categories.${c}`) }))]} />
    <TextField form="filters" type="date" name="from" label={t("catalog.from")} defaultValue={values.from} error={errors.from} />
    <TextField form="filters" type="date" name="to" label={t("catalog.to")} defaultValue={values.to} error={errors.to} />
    <button type="submit">{t("catalog.apply")}</button>
    <Link href="/">{t("catalog.reset")}</Link>
  </form>
);

const Catalog = async ({ searchParams }: { searchParams: SearchParams }) => {
  const values = pickFilters(await searchParams);
  const { query, errors } = validFilters(values);
  const base = await cachedCatalog(query.locationId, query.category);
  // Доступність на дати — наживо (без кешу): ключі з датами мали б високу кардинальність.
  const live = query.from && query.to ? await api(ROUTES.catalog, { query }) : null;
  const free = new Map(live?.ok ? live.data.items.map((i) => [`${i.modelId}:${i.location.id}`, i.freeUnits]) : []);
  const liveFailed = live !== null && !live.ok;
  return (
    <>
      <Filters data={base} values={values} errors={errors} />
      {liveFailed ? <p role="alert">{t("catalog.availabilityFailed")}</p> : null}
      {base.items.length === 0 ? <p>{t("catalog.empty")}</p> : null}
      <ul className="cards">
        {base.items.map((item) => {
          const freeUnits = free.get(`${item.modelId}:${item.location.id}`);
          return (
            <li key={`${item.modelId}:${item.location.id}`} className="card">
              <h2>
                <Link href={`/models/${item.modelId}?locationId=${item.location.id}`}>{item.name}</Link>
              </h2>
              <p>{`${item.location.name} · ${t(`categories.${item.category}`)}`}</p>
              <p>{t("catalog.priceFrom", { price: formatMoney(item.priceFrom.amountMinor, item.priceFrom.currency) })}</p>
              <p>
                {liveFailed
                  ? null
                  : freeUnits === undefined || freeUnits === null
                  ? t("catalog.pickDates")
                  : freeUnits > 0
                    ? t("catalog.free", { free: freeUnits, total: item.totalUnits })
                    : t("catalog.busy")}
              </p>
            </li>
          );
        })}
      </ul>
      <h2>{t("catalog.kits")}</h2>
      <ul className="cards">
        {base.kits.map((kit) => (
          <li key={kit.id} className="card">
            <h3>{`${kit.name} (${t("catalog.kitDiscount", { percent: kit.discountPercent })})`}</h3>
            <ul>
              {kit.parts.map((p) => (
                <li key={p.modelId}>{t("quote.line", { name: p.modelName, quantity: p.quantity })}</li>
              ))}
            </ul>
            <Link href={`/book?kitId=${kit.id}${query.locationId ? `&locationId=${query.locationId}` : ""}`}>{t("catalog.bookKit")}</Link>
          </li>
        ))}
      </ul>
    </>
  );
};

export default function CatalogPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <h1>{t("catalog.title")}</h1>
      <Catalog searchParams={searchParams} />
    </>
  );
}
