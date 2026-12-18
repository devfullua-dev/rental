// Лист очікування на справжньому PostgreSQL: місце ніколи не пропонується двом одночасно.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FlowError, acceptOffer, lapseWaitlistEntries, loadMyBookings, cancelBooking, createBooking, declineOffer, expireOffer, joinWaitlist, offerReleased, schema } from "../src/index.ts";
import { requestHash } from "../src/flows/request-hash.ts";
import { type TestDb, startPostgres } from "./containers.ts";
import { countLockWaiters } from "./lock-waiters.ts";
import { IDS, bookingRequest, clientId, ctxAt, seedFixture } from "./fixture.ts";

let t: TestDb;
const NOW = "2026-06-01T08:00:00Z";
const S = "2026-06-10T07:00:00Z";
const E = "2026-06-11T07:00:00Z";
const pendingOffers = () => t.db.select().from(schema.waitlistOffers).where(eq(schema.waitlistOffers.status, "pending"));
const entryOf = async (userId: string) => (await t.db.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.userId, userId)))[0]!;

beforeAll(async () => {
  t = await startPostgres();
  await seedFixture(t, { kayaks: 1, clients: 10 });
}, 240_000);
afterAll(async () => t?.stop());

describe("лист очікування", () => {
  let holder: string;

  it("модель зайнята — клієнти стають у чергу; повтор запису ідемпотентний, дубль — помилка", async () => {
    holder = (await createBooking(ctxAt(t, NOW), clientId(1), bookingRequest(S, E))).booking.id;
    const req = { ...bookingRequest(S, E), idempotencyKey: randomUUID() };
    const first = await joinWaitlist(ctxAt(t, "2026-06-01T08:01:00Z"), clientId(2), req);
    expect((await joinWaitlist(ctxAt(t, "2026-06-01T08:01:00Z"), clientId(2), req)).replayed).toBe(true);
    expect(first.entry.status).toBe("waiting");
    const dup = await joinWaitlist(ctxAt(t, "2026-06-01T08:02:00Z"), clientId(2), bookingRequest(S, E)).catch((e: unknown) => e);
    expect(dup).toBeInstanceOf(FlowError);
    expect((dup as FlowError).slug).toBe("already-on-waitlist");
    await joinWaitlist(ctxAt(t, "2026-06-01T08:03:00Z"), clientId(3), bookingRequest(S, E));
    expect((await offerReleased(ctxAt(t, "2026-06-01T08:04:00Z"), IDS.loc, IDS.kayak)).notifications).toEqual([]);
  });

  it("звільнене місце: паралельні спроби запропонувати — рівно одна пропозиція, першому в черзі", async () => {
    await cancelBooking(ctxAt(t, "2026-06-01T09:00:00Z"), clientId(1), holder);
    const results = await Promise.all(Array.from({ length: 8 }, () => offerReleased(ctxAt(t, "2026-06-01T09:00:01Z"), IDS.loc, IDS.kayak)));
    expect(results.flatMap((r) => r.notifications)).toHaveLength(1);
    const offers = await pendingOffers();
    expect(offers).toHaveLength(1);
    expect(offers[0]!.entryId).toBe((await entryOf(clientId(2))).id);
    // Утримання пропозиції не дає забронювати це місце іншим.
    const err = await createBooking(ctxAt(t, "2026-06-01T09:01:00Z"), clientId(5), bookingRequest(S, E)).catch((e: unknown) => e);
    expect(err).toMatchObject({ slug: "unit-unavailable" });
  });

  it("відмова — місце переходить наступному; спливла пропозиція закривається рівно раз", async () => {
    const [offer] = await pendingOffers();
    await declineOffer(ctxAt(t, "2026-06-01T09:05:00Z"), clientId(2), { offerId: offer!.id, idempotencyKey: randomUUID() });
    await offerReleased(ctxAt(t, "2026-06-01T09:05:01Z"), IDS.loc, IDS.kayak);
    const [next] = await pendingOffers();
    expect(next!.entryId).toBe((await entryOf(clientId(3))).id);
    expect((await expireOffer(ctxAt(t, "2026-06-01T09:35:00Z"), next!.id)).notifications).toEqual([]);
    expect((await expireOffer(ctxAt(t, "2026-06-01T09:35:01Z"), next!.id)).notifications.map((n) => n.kind)).toEqual(["waitlist-offer-expired"]);
    expect((await expireOffer(ctxAt(t, "2026-06-01T09:40:00Z"), next!.id)).notifications).toEqual([]);
    const err = await acceptOffer(ctxAt(t, "2026-06-01T09:41:00Z"), clientId(3), { offerId: next!.id, idempotencyKey: randomUUID() }).catch((e: unknown) => e);
    expect(err).toMatchObject({ slug: "offer-expired" });
  });

  it("прийняття: утримання стає бронню, повтор з тим самим ключем — той самий результат", async () => {
    await joinWaitlist(ctxAt(t, "2026-06-01T10:00:00Z"), clientId(4), bookingRequest(S, E));
    await offerReleased(ctxAt(t, "2026-06-01T10:00:01Z"), IDS.loc, IDS.kayak);
    const [offer] = await pendingOffers();
    const key = randomUUID();
    expect(await acceptOffer(ctxAt(t, "2026-06-01T10:10:00Z"), clientId(5), { offerId: offer!.id, idempotencyKey: key }).catch((e: unknown) => (e as FlowError).slug)).toBe("forbidden");
    const r = await acceptOffer(ctxAt(t, "2026-06-01T10:10:00Z"), clientId(4), { offerId: offer!.id, idempotencyKey: key });
    expect(r.booking).toMatchObject({ status: "confirmed", items: [{ unitId: IDS.k1 }] });
    expect((await acceptOffer(ctxAt(t, "2026-06-01T10:11:00Z"), clientId(4), { offerId: offer!.id, idempotencyKey: key })).booking.id).toBe(r.booking.id);
    const holds = await t.db.select().from(schema.unitHolds).where(and(eq(schema.unitHolds.unitId, IDS.k1), eq(schema.unitHolds.active, true)));
    expect(holds.map((h) => [h.kind, h.bookingId])).toEqual([["booking", r.booking.id]]);
  });

  it("регресія: прийняття після початку інтервалу — booking-in-past; ключ іншої броні — idempotency-conflict", async () => {
    const slug = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e as FlowError).slug);
    await joinWaitlist(ctxAt(t, "2026-06-20T06:00:00Z"), clientId(6), bookingRequest("2026-06-20T07:00:00Z", "2026-06-20T09:00:00Z"));
    await offerReleased(ctxAt(t, "2026-06-20T06:50:00Z"), IDS.loc, IDS.kayak);
    const [late] = await pendingOffers();
    expect(await slug(acceptOffer(ctxAt(t, "2026-06-20T07:05:00Z"), clientId(6), { offerId: late!.id, idempotencyKey: randomUUID() }))).toBe("booking-in-past");
    await expireOffer(ctxAt(t, "2026-06-20T07:21:00Z"), late!.id);

    const own = await createBooking(ctxAt(t, "2026-06-21T06:00:00Z"), clientId(7), bookingRequest("2026-08-01T07:00:00Z", "2026-08-01T09:00:00Z"));
    const ownKey = (await t.db.select().from(schema.bookings).where(eq(schema.bookings.id, own.booking.id)))[0]!.idempotencyKey;
    await joinWaitlist(ctxAt(t, "2026-06-21T06:00:00Z"), clientId(7), bookingRequest("2026-07-10T07:00:00Z", "2026-07-10T09:00:00Z"));
    await offerReleased(ctxAt(t, "2026-06-21T06:01:00Z"), IDS.loc, IDS.kayak);
    const [offer] = await pendingOffers();
    expect(await slug(acceptOffer(ctxAt(t, "2026-06-21T06:05:00Z"), clientId(7), { offerId: offer!.id, idempotencyKey: ownKey }))).toBe("idempotency-conflict");
  });
});

describe("регресія: паралельний повтор запису в чергу", () => {
  it("той самий ключ, перший запит ще не зафіксовано — другий повертає той самий запис, а не already-on-waitlist", async () => {
    const req = { ...bookingRequest("2026-06-20T07:00:00Z", "2026-06-21T07:00:00Z"), idempotencyKey: randomUUID() };
    const [model] = await t.db.select().from(schema.models).where(eq(schema.models.id, IDS.kayak));
    // Перший «запит»: рядок з тим самим ключем вставлено в незафіксованій транзакції.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const first = t.db.transaction(async (tx) => {
      await tx.insert(schema.waitlistEntries).values({
        id: randomUUID(), userId: clientId(9), locationId: IDS.loc, targetKind: "model", modelId: IDS.kayak, kitId: null, targetName: model!.name,
        startsAt: new Date(req.interval.startsAt), endsAt: new Date(req.interval.endsAt), contactName: req.contact.name, contactPhone: req.contact.phone,
        contactEmail: req.contact.email, status: "waiting", idempotencyKey: req.idempotencyKey, requestHash: requestHash(req), createdAt: new Date(NOW),
      });
      await gate;
    });
    // Другий запит не бачить рядка і чекає на унікальному індексі, доки перший не зафіксується.
    const second = joinWaitlist(ctxAt(t, NOW), clientId(9), req);
    const settled = second.then(() => true, () => true);
    while (!(await Promise.race([settled, Promise.resolve(false)])) && (await countLockWaiters(t.db)) === 0) { /* чекаємо на блокування */ }
    release();
    await first;
    const result = await second;
    expect(result.replayed).toBe(true);
    const rows = await t.db.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.userId, clientId(9)));
    expect(rows.map((r) => r.id)).toEqual([result.entry.id]);
  });
});

describe("регресія: запис черги, інтервал якого почався", () => {
  it("звірка переводить його у кінцевий стан, «Мої броні» його не показують; повтор — no-op", async () => {
    const req = { ...bookingRequest("2026-06-25T07:00:00Z", "2026-06-26T07:00:00Z"), idempotencyKey: randomUUID() };
    const { entry } = await joinWaitlist(ctxAt(t, NOW), clientId(10), req);
    expect((await loadMyBookings(t.db, clientId(10), new Date(NOW))).waitlist.map((w) => w.entry.id)).toEqual([entry.id]);
    const after = "2026-06-25T07:00:00Z";
    expect((await loadMyBookings(t.db, clientId(10), new Date(after))).waitlist).toEqual([]);
    expect(await lapseWaitlistEntries(ctxAt(t, "2026-06-25T06:59:59Z"), 100)).not.toContain(entry.id);
    expect(await lapseWaitlistEntries(ctxAt(t, after), 100)).toContain(entry.id);
    expect(await lapseWaitlistEntries(ctxAt(t, after), 100)).not.toContain(entry.id);
    expect((await entryOf(clientId(10))).status).toBe("cancelled");
  });
});
