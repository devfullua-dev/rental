// Читання каталогу, моделі, календаря доступності й розрахунок ціни.
import type { AvailabilityResponse, CatalogQuery, CatalogResponse, KitSummary, Location, ModelDetail, Quote } from "@rental/contracts";
import { AVAILABILITY_DAYS } from "@rental/contracts";
import { type Occupancy, type UnitInfo, addLocalDaysToDate, blockedUntil, countFree, dayAvailability, localCalendar, priceFrom, quote, startOfLocalDate } from "@rental/domain";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Db } from "../client.ts";
import { FlowError, type QuoteCommand } from "../flows/context.ts";
import { loadOccupancy, loadUnits } from "../flows/occupancy.ts";
import { loadLocation, resolveTarget } from "../flows/targets.ts";
import { kitParts, kits, locations, models, tariffs, units } from "../schema.ts";

/** Публічна, незалежна від дат частина каталогу — її кешує api. */
export interface CatalogBase {
  locations: Location[];
  offers: { modelId: string; name: string; category: ModelDetail["category"]; location: Location; priceFromMinor: number; totalUnits: number; maxMaintenanceMinutes: number }[];
  kits: KitSummary[];
}

export const loadCatalogBase = async (db: Db): Promise<CatalogBase> => {
  const locs = await db.select().from(locations).orderBy(asc(locations.name));
  const rows = await db.select({ model: models, tariff: tariffs }).from(models).innerJoin(tariffs, eq(tariffs.modelId, models.id)).orderBy(asc(models.name));
  // Одиниці в ремонті не рахуються: з ремонту вони не повертаються (регресія: «всього» показувало й зламані).
  const unitRows = await db.select({ modelId: units.modelId, locationId: units.locationId }).from(units).where(isNull(units.inRepairSince));
  const kitRows = await db.select().from(kits).orderBy(asc(kits.name));
  const partRows = await db.select({ part: kitParts, name: models.name }).from(kitParts).innerJoin(models, eq(models.id, kitParts.modelId));
  const locById = new Map(locs.map((l) => [l.id, l]));
  return {
    locations: locs,
    offers: rows.map(({ model, tariff }) => ({
      modelId: model.id, name: model.name, category: model.category, location: locById.get(tariff.locationId)!,
      priceFromMinor: priceFrom(tariff), maxMaintenanceMinutes: tariff.maintenanceMinutes,
      totalUnits: unitRows.filter((u) => u.modelId === model.id && u.locationId === tariff.locationId).length,
    })),
    kits: kitRows.map((k) => ({
      id: k.id, name: k.name, discountPercent: k.discountPercent,
      parts: partRows.filter((p) => p.part.kitId === k.id).map((p) => ({ modelId: p.part.modelId, modelName: p.name, quantity: p.part.quantity })),
    })),
  };
};

/** Каталог з доступністю на вибрані дати (дні — за календарем пункту). Доступність рахується наживо. */
export const buildCatalog = async (db: Db, base: CatalogBase, q: CatalogQuery): Promise<CatalogResponse> => {
  const offers = base.offers.filter((o) => (!q.locationId || o.location.id === q.locationId) && (!q.category || o.category === q.category));
  const { from, to } = q;
  // По одному запиту одиниць і зайнятості на пункт; пункти — паралельно.
  const perLocation = new Map<string, { units: UnitInfo[]; occupancy: Occupancy[]; start: Date; end: Date }>();
  if (from && to) {
    const locIds = [...new Set(offers.map((o) => o.location.id))];
    await Promise.all(locIds.map(async (locId) => {
      const zone = offers.find((o) => o.location.id === locId)!.location.timeZone;
      const start = startOfLocalDate(from, zone);
      const end = startOfLocalDate(addLocalDaysToDate(to, 1, zone), zone);
      const maxMaintenance = Math.max(...offers.filter((o) => o.location.id === locId).map((o) => o.maxMaintenanceMinutes));
      const unitList = await loadUnits(db, locId, offers.filter((o) => o.location.id === locId).map((o) => o.modelId));
      const occupancy = await loadOccupancy(db, unitList.map((u) => u.id), start, blockedUntil(end, maxMaintenance));
      perLocation.set(locId, { units: unitList, occupancy, start, end });
    }));
  }
  const items: CatalogResponse["items"] = offers.map((o) => {
    const loc = perLocation.get(o.location.id);
    const freeUnits = loc ? countFree(o.modelId, loc.units, loc.occupancy, { start: loc.start, end: blockedUntil(loc.end, o.maxMaintenanceMinutes) }) : null;
    return {
      modelId: o.modelId, name: o.name, category: o.category, location: o.location,
      priceFrom: { amountMinor: o.priceFromMinor, currency: o.location.currency }, freeUnits, totalUnits: o.totalUnits,
    };
  });
  return { items, locations: base.locations, kits: base.kits };
};

export const loadModelDetail = async (db: Db, id: string): Promise<ModelDetail> => {
  const [model] = await db.select().from(models).where(eq(models.id, id));
  if (!model) throw new FlowError("not-found");
  const rows = await db.select({ tariff: tariffs, location: locations }).from(tariffs).innerJoin(locations, eq(locations.id, tariffs.locationId)).where(eq(tariffs.modelId, id)).orderBy(asc(locations.name));
  const unitRows = await db.select({ locationId: units.locationId }).from(units).where(and(eq(units.modelId, id), isNull(units.inRepairSince)));
  return {
    id: model.id, name: model.name, category: model.category, description: model.description,
    offers: rows.map(({ tariff: { modelId: _m, locationId: _l, ...tariff }, location }) => ({
      location, tariff, totalUnits: unitRows.filter((u) => u.locationId === location.id).length,
    })),
  };
};

/** Календар доступності на 60 днів у часовому поясі пункту. */
export const loadAvailability = async (db: Db, modelId: string, locationId: string, from: string): Promise<AvailabilityResponse> => {
  const location = await loadLocation(db, locationId);
  const [tariff] = await db.select().from(tariffs).where(and(eq(tariffs.modelId, modelId), eq(tariffs.locationId, locationId)));
  if (!tariff) throw new FlowError("not-found");
  const days = localCalendar(from, AVAILABILITY_DAYS, location.timeZone);
  const unitList = await loadUnits(db, locationId, [modelId]);
  const occupancy = await loadOccupancy(db, unitList.map((u) => u.id), days[0]!.start, days.at(-1)!.end);
  return { modelId, location, days: dayAvailability(modelId, days, unitList, occupancy) };
};

export const loadQuote = async (db: Db, req: QuoteCommand): Promise<Quote> => {
  const target = await resolveTarget(db, req.locationId, req.target);
  return quote({
    parts: target.priced, discountPercent: target.discountPercent,
    start: new Date(req.interval.startsAt), end: new Date(req.interval.endsAt), zone: target.location.timeZone,
  });
};
