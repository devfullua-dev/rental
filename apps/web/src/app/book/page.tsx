// Оформлення броні — динамічний SSR (параметри з URL, сесія).
import { randomUUID } from "node:crypto";
import { type BookingTarget, Id, LocalDateTime } from "@rental/contracts";
import Link from "next/link";
import { Suspense } from "react";
import { BookingForm } from "../../components/booking-form.tsx";
import { cachedCatalog, cachedModel } from "../../lib/catalog-data.ts";
import { t } from "../../lib/i18n.ts";
import { currentUser } from "../../lib/session.ts";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

const Book = async ({ searchParams }: { searchParams: SearchParams }) => {
  const sp = await searchParams;
  const user = await currentUser();
  if (!user || user.role !== "client") return <p role="alert">{t("app.loginRequired")}</p>;
  const catalog = await cachedCatalog(undefined, undefined);
  const modelId = Id.safeParse(one(sp.modelId));
  const kitId = Id.safeParse(one(sp.kitId));
  let target: BookingTarget | null = null;
  let title = "";
  let locations = catalog.locations.map((l) => ({ id: l.id, name: l.name }));
  if (modelId.success) {
    const model = await cachedModel(modelId.data);
    if (model) {
      target = { kind: "model", modelId: model.id };
      title = t("book.model", { name: model.name });
      locations = model.offers.map((o) => ({ id: o.location.id, name: o.location.name }));
    }
  } else if (kitId.success) {
    const kit = catalog.kits.find((k) => k.id === kitId.data);
    if (kit) {
      target = { kind: "kit", kitId: kit.id };
      title = t("book.kit", { name: kit.name });
    }
  }
  if (!target) return <Link href="/">{t("catalog.title")}</Link>;
  const wanted = one(sp.locationId);
  const modelNames = Object.fromEntries(catalog.items.map((i) => [i.modelId, i.name]));
  const local = (v: string | undefined) => (LocalDateTime.safeParse(v).success ? v : undefined);
  return (
    <>
      <h2>{title}</h2>
      <BookingForm
        target={target}
        locations={locations}
        defaults={{ locationId: locations.find((l) => l.id === wanted)?.id ?? locations[0]!.id, start: local(one(sp.start)), end: local(one(sp.end)), name: user.name }}
        // Ключ ідемпотентності на кожне відкриття форми: повторне надсилання не створить дубля.
        idempotencyKey={randomUUID()}
        waitlistKey={randomUUID()}
        modelNames={modelNames}
      />
    </>
  );
};

export default function BookPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <h1>{t("book.title")}</h1>
      <Suspense fallback={<p>{t("app.loading")}</p>}>
        <Book searchParams={searchParams} />
      </Suspense>
    </>
  );
}
