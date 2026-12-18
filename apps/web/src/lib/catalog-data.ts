import "server-only";
// Кешовані засобами Next.js публічні дані з тегами для точкової інвалідації (unstable_cache + updateTag у Server Actions).
// Cache Components не використовуються: з ними динамічні частини сторінки приходять потоком у <Suspense> і без
// JavaScript не показуються, а ТЗ вимагає, щоб форми повністю працювали з вимкненим JS (див. docs/adr/0004-cache.md).
import { ROUTES } from "@rental/contracts";
import { unstable_cache } from "next/cache";
import { publicApi, publicApiResult } from "./api.ts";
import { availabilityTag, catalogTag, modelTag } from "./tags.ts";

/** Каталог без дат (ціни «від», склад комплектів). Доступність на дати читається наживо. */
export const cachedCatalog = (locationId: string | undefined, category: string | undefined) =>
  // Бронювання через web скидає тег одразу (updateTag); зміни воркера — не пізніше за revalidate.
  unstable_cache(
    async () => publicApi(ROUTES.catalog, { query: { ...(locationId && { locationId }), ...(category && { category }) } as never }),
    ["catalog", locationId ?? "", category ?? ""],
    { tags: [catalogTag], revalidate: 60 },
  )();

export const cachedModel = (id: string) =>
  unstable_cache(
    async () => {
      const r = await publicApiResult(ROUTES.getModel, { params: { id } });
      // Лише справжній 404 кешується як «немає моделі». Збій API — виняток: він не потрапляє в кеш,
      // і сторінка показує помилку з повтором замість закешованого «не знайдено».
      if (r.ok) return r.data;
      if (r.status === 404) return null;
      throw new Error(`API model: ${r.status}`);
    },
    ["model", id],
    { tags: [modelTag(id)], revalidate: 300 },
  )();

/** Календар на 60 днів від «сьогодні» в поясі пункту (визначає API за своїм годинником). */
export const cachedAvailability = (id: string, locationId: string) =>
  unstable_cache(
    async () => publicApi(ROUTES.getAvailability, { params: { id }, query: { locationId } }),
    ["availability", id, locationId],
    // Лише свій тег: catalog скидає кожна бронь, і з ним скидались би календарі всіх моделей.
    { tags: [availabilityTag(id, locationId)], revalidate: 60 },
  )();

export const cachedUsers = () =>
  unstable_cache(async () => (await publicApi(ROUTES.listUsers)).users, ["users"], { tags: ["users"], revalidate: 3_600 })();
