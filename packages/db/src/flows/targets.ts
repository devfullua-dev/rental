// Розв'язання цілі броні (модель чи комплект) у частини з тарифами пункту.
import type { BookingTarget, Location } from "@rental/contracts";
import type { PartRequest, PricedPart } from "@rental/domain";
import { and, eq, inArray } from "drizzle-orm";
import type { Db, Tx } from "../client.ts";
import { kitParts, kits, locations, models, tariffs } from "../schema.ts";
import { FlowError } from "./context.ts";

export interface ResolvedTarget {
  location: Location;
  targetName: string;
  discountPercent: number;
  priced: PricedPart[];
  parts: PartRequest[];
}

export const loadLocation = async (db: Db | Tx, locationId: string): Promise<Location> => {
  const [row] = await db.select().from(locations).where(eq(locations.id, locationId));
  if (!row) throw new FlowError("not-found");
  return row;
};

export const resolveTarget = async (db: Db | Tx, locationId: string, target: BookingTarget): Promise<ResolvedTarget> => {
  const location = await loadLocation(db, locationId);
  let wanted: { modelId: string; quantity: number }[];
  let targetName: string;
  let discountPercent = 0;
  if (target.kind === "model") {
    wanted = [{ modelId: target.modelId, quantity: 1 }];
    targetName = "";
  } else {
    const [kit] = await db.select().from(kits).where(eq(kits.id, target.kitId));
    if (!kit) throw new FlowError("not-found");
    wanted = await db.select({ modelId: kitParts.modelId, quantity: kitParts.quantity }).from(kitParts).where(eq(kitParts.kitId, kit.id));
    targetName = kit.name;
    discountPercent = kit.discountPercent;
  }
  const ids = wanted.map((w) => w.modelId);
  const rows = await db
    .select({ model: models, tariff: tariffs })
    .from(models)
    .innerJoin(tariffs, and(eq(tariffs.modelId, models.id), eq(tariffs.locationId, locationId)))
    .where(inArray(models.id, ids));
  if (rows.length !== ids.length) throw new FlowError("not-found");
  const byId = new Map(rows.map((r) => [r.model.id, r]));
  const priced: PricedPart[] = wanted.map((w) => {
    const r = byId.get(w.modelId)!;
    const { modelId: _m, locationId: _l, ...tariff } = r.tariff;
    return { modelId: w.modelId, modelName: r.model.name, quantity: w.quantity, tariff };
  });
  if (target.kind === "model") targetName = priced[0]!.modelName;
  return {
    location,
    targetName,
    discountPercent,
    priced,
    parts: priced.map((p) => ({ modelId: p.modelId, quantity: p.quantity, maintenanceMinutes: p.tariff.maintenanceMinutes })),
  };
};
