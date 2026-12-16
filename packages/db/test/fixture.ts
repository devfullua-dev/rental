// Мінімальні довідкові дані для тестів потоків: пункт, байдарка, весло, комплект, клієнти, співробітник.
import { randomUUID } from "node:crypto";
import type { CreateBookingRequest } from "@rental/contracts";
import { type FlowContext, schema } from "../src/index.ts";
import type { TestDb } from "./containers.ts";

export const IDS = {
  loc: "a0000000-0000-4000-8000-000000000001",
  kayak: "a0000000-0000-4000-8000-000000000002",
  paddle: "a0000000-0000-4000-8000-000000000003",
  kit: "a0000000-0000-4000-8000-000000000004",
  staff: "a0000000-0000-4000-8000-000000000005",
  k1: "a0000000-0000-4000-8000-000000000011",
  k2: "a0000000-0000-4000-8000-000000000012",
  p1: "a0000000-0000-4000-8000-000000000021",
  p2: "a0000000-0000-4000-8000-000000000022",
  p3: "a0000000-0000-4000-8000-000000000023",
};
export const clientId = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const seedFixture = async (t: TestDb, { kayaks = 2, clients = 60, paddles = 2 } = {}) => {
  const { db } = t;
  await db.insert(schema.locations).values({ id: IDS.loc, name: "Київ", timeZone: "Europe/Kyiv", currency: "UAH" });
  await db.insert(schema.models).values([
    { id: IDS.kayak, name: "Байдарка", category: "boats", description: "" },
    { id: IDS.paddle, name: "Весло", category: "boats", description: "" },
  ]);
  const tariff = { locationId: IDS.loc, currency: "UAH" as const, weekendPercent: 125, lateFeePerHour: 5_000 };
  await db.insert(schema.tariffs).values([
    { ...tariff, modelId: IDS.kayak, day1: 80_000, days2to6: 70_000, days7plus: 60_000, deposit: 300_000, maintenanceMinutes: 180 },
    { ...tariff, modelId: IDS.paddle, day1: 10_000, days2to6: 9_000, days7plus: 8_000, deposit: 20_000, maintenanceMinutes: 30 },
  ]);
  await db.insert(schema.units).values([
    ...[IDS.k1, IDS.k2].slice(0, kayaks).map((id, i) => ({ id, modelId: IDS.kayak, locationId: IDS.loc, inventoryNumber: `K-00${i + 1}` })),
    ...[IDS.p1, IDS.p2, IDS.p3].slice(0, paddles).map((id, i) => ({ id, modelId: IDS.paddle, locationId: IDS.loc, inventoryNumber: `P-00${i + 1}` })),
  ]);
  await db.insert(schema.kits).values({ id: IDS.kit, name: "Байдарка на двох", discountPercent: 10 });
  await db.insert(schema.kitParts).values([
    { kitId: IDS.kit, modelId: IDS.kayak, quantity: 1 },
    { kitId: IDS.kit, modelId: IDS.paddle, quantity: 2 },
  ]);
  await db.insert(schema.users).values([
    { id: IDS.staff, name: "Співробітник", role: "staff", locationId: IDS.loc },
    ...Array.from({ length: clients }, (_, i) => ({ id: clientId(i + 1), name: `Клієнт ${i + 1}`, role: "client" as const })),
  ]);
};

export const ctxAt = (t: TestDb, iso: string): FlowContext => ({ db: t.db, now: new Date(iso), requestId: "test", newId: randomUUID });

export const bookingRequest = (start: string, end: string, target: CreateBookingRequest["target"] = { kind: "model", modelId: IDS.kayak }): CreateBookingRequest => ({
  idempotencyKey: randomUUID(),
  locationId: IDS.loc,
  target,
  interval: { startsAt: start, endsAt: end },
  contact: { name: "Олена", phone: "+380671234567", email: "olena@example.com" },
});
