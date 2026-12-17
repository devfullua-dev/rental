import "server-only";
// Кешовані засобами Next.js публічні дані (Cache Components) з тегами для точкової інвалідації.
import { ROUTES } from "@rental/contracts";
import { cacheLife, cacheTag } from "next/cache";
import { publicApi, publicApiResult } from "./api.ts";
import { availabilityTag, catalogTag, modelTag } from "./tags.ts";

/** Каталог без дат (ціни «від», склад комплектів). Доступність на дати читається наживо. */
export const cachedCatalog = async (locationId: string | undefined, category: string | undefined) => {
  "use cache";
  cacheTag(catalogTag);
  // Бронювання через web скидає тег одразу (updateTag); зміни воркера — не пізніше за revalidate.
  cacheLife({ stale: 30, revalidate: 60, expire: 600 });
  return publicApi(ROUTES.catalog, { query: { ...(locationId && { locationId }), ...(category && { category }) } as never });
};

export const cachedModel = async (id: string) => {
  "use cache";
  cacheTag(modelTag(id));
  cacheLife({ stale: 60, revalidate: 300, expire: 3_600 });
  const r = await publicApiResult(ROUTES.getModel, { params: { id } });
  // Лише справжній 404 кешується як «немає моделі». Збій API — виняток: він не потрапляє в кеш,
  // і сторінка показує помилку з повтором замість закешованого «не знайдено».
  if (r.ok) return r.data;
  if (r.status === 404) return null;
  throw new Error(`API model: ${r.status}`);
};

/** Календар на 60 днів від «сьогодні» в поясі пункту (визначає API за своїм годинником). */
export const cachedAvailability = async (id: string, locationId: string) => {
  "use cache";
  cacheTag(availabilityTag(id, locationId), catalogTag);
  cacheLife({ stale: 30, revalidate: 60, expire: 600 });
  return publicApi(ROUTES.getAvailability, { params: { id }, query: { locationId } });
};

export const cachedUsers = async () => {
  "use cache";
  cacheTag("users");
  cacheLife("hours");
  return (await publicApi(ROUTES.listUsers)).users;
};
