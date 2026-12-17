// Регресія: утримання пропозиції листа очікування не блокує прийом і не лишається на одиниці в ремонті.
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
  cancelBooking, confirmBooking, createBooking, handleOverdue, issueBooking, joinWaitlist, offerReleased, receiveBooking, schema, sendToRepair,
} from "../src/index.ts";
import { type TestDb, startPostgres } from "./containers.ts";
import { IDS, bookingRequest, clientId, ctxAt, seedFixture } from "./fixture.ts";

const NOW = "2026-06-01T08:00:00Z";
const staff = { id: IDS.staff, locationId: IDS.loc };
let t: TestDb | undefined;
afterEach(async () => {
  await t?.stop();
  t = undefined;
});

const offers = (db: TestDb) => db.db.select().from(schema.waitlistOffers);
const offerHolds = async (db: TestDb, offerId: string) =>
  (await db.db.select().from(schema.unitHolds).where(eq(schema.unitHolds.offerId, offerId))).filter((h) => h.active);

/** Клієнт 3 у черзі на [S, E); місце звільняє відміна броні клієнта 2 — пропозиція утримує одиницю. */
const offerFor = async (db: TestDb, s: string, e: string) => {
  const holder = await createBooking(ctxAt(db, NOW), clientId(2), bookingRequest(s, e));
  await joinWaitlist(ctxAt(db, NOW), clientId(3), bookingRequest(s, e));
  await cancelBooking(ctxAt(db, "2026-06-01T08:10:00Z"), clientId(2), holder.booking.id);
  await offerReleased(ctxAt(db, "2026-06-01T08:11:00Z"), IDS.loc, IDS.kayak);
  const [offer] = await offers(db);
  return { offer: offer!, unitId: holder.booking.items[0]!.unitId };
};

describe("утримання пропозицій при пізньому поверненні й ремонті", () => {
  it("пізнє повернення зачіпає пропозицію, іншої одиниці немає — прийом проходить, пропозиція закривається, запис знову в черзі", async () => {
    t = await startPostgres();
    await seedFixture(t, { kayaks: 1, clients: 3 });
    const late = await createBooking(ctxAt(t, NOW), clientId(1), bookingRequest("2026-06-02T07:00:00Z", "2026-06-03T07:00:00Z"));
    await confirmBooking(ctxAt(t, NOW), clientId(1), late.booking.id);
    // Одиниця вільна з 10:00 (07:00 + 3 год обслуговування): пропозиція утримує її з 10:00.
    const { offer } = await offerFor(t, "2026-06-03T10:00:00Z", "2026-06-04T07:00:00Z");
    await issueBooking(ctxAt(t, "2026-06-02T07:05:00Z"), staff, late.booking.id);
    // Прострочення ще триває: воркер (07:30 + 3 год > 10:00) уже не може втримати пропозицію — закриває її, не падаючи.
    const overdue = await handleOverdue(ctxAt(t, "2026-06-03T07:30:00Z"), late.booking.id);
    expect(overdue.notifications.map((n) => n.kind)).toEqual(["waitlist-offer-expired"]);
    const r = await receiveBooking(ctxAt(t, "2026-06-03T08:00:00Z"), staff, late.booking.id);
    expect(r.booking.status).toBe("returned");
    const [closed] = await t.db.select().from(schema.waitlistOffers).where(eq(schema.waitlistOffers.id, offer.id));
    expect(closed!.status).toBe("expired");
    expect(await offerHolds(t, offer.id)).toEqual([]);
    const [entry] = await t.db.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.id, offer.entryId));
    expect(entry!.status).toBe("waiting");
  }, 240_000);

  it("ремонт одиниці з пропозицією — пропозиція переїжджає на вільну одиницю", async () => {
    t = await startPostgres();
    await seedFixture(t, { kayaks: 2, clients: 3 });
    const s = "2026-06-10T07:00:00Z";
    const e = "2026-06-11T07:00:00Z";
    // Обидві одиниці зайняті: перша — клієнтом 1, друга — клієнтом 2 (його відміна дасть пропозицію).
    const first = await createBooking(ctxAt(t, NOW), clientId(1), bookingRequest(s, e));
    const { offer, unitId } = await offerFor(t, s, e);
    await cancelBooking(ctxAt(t, "2026-06-01T08:20:00Z"), clientId(1), first.booking.id);
    const repair = await sendToRepair(ctxAt(t, "2026-06-01T09:00:00Z"), staff, unitId);
    expect(repair.atRisk).toEqual([]);
    const holds = await offerHolds(t, offer.id);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.unitId).not.toBe(unitId);
    expect((await offers(t))[0]!.status).toBe("pending");
  }, 240_000);
});
