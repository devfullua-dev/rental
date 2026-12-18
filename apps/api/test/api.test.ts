// HTTP API на справжніх PostgreSQL і Redis.
import { randomUUID } from "node:crypto";
import { QUEUE_NAME } from "@rental/contracts";
import { BULL_PREFIX, createRedis, pendingOutbox, redisReady } from "@rental/db";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type Harness, client, dumpServerErrorsOnFailure, startHarness } from "./harness.ts";

let h: Harness;
const OLENA = "5eed0004-0000-4000-8000-000000000001";
const TARAS = "5eed0004-0000-4000-8000-000000000002";
const KYIV_STAFF = "5eed0004-0000-4000-8000-000000000004";
const KYIV = "5eed0001-0000-4000-8000-000000000001";
const CANOE = "5eed0002-0000-4000-8000-000000000004";

const bookingBody = (start: string, end: string, modelId = CANOE) => ({
  idempotencyKey: randomUUID(), locationId: KYIV, target: { kind: "model", modelId },
  interval: { startsAt: start, endsAt: end }, contact: { name: "Олена", phone: "+380671234567", email: "olena@example.com" },
});

beforeAll(async () => {
  h = await startHarness();
}, 240_000);
afterAll(async () => h?.stop());
afterEach((ctx) => dumpServerErrorsOnFailure(ctx, h));

describe("загальне", () => {
  it("health і користувачі сиду", async () => {
    const c = client(h);
    expect((await c.get("/health")).body).toEqual({ status: "ok", redis: "up" });
    expect((await c.get("/auth/users")).body!.users).toHaveLength(5);
  });
  it("календар без from — від сьогодні в поясі пункту за годинником сервера", async () => {
    const r = await client(h).get(`/models/${CANOE}/availability?locationId=${KYIV}`);
    expect(r.body!.days).toHaveLength(60);
    expect(r.body!.days[0].date).toBe("2026-06-15");
  });
  it("помилки — application/problem+json з type із каталогу", async () => {
    const c = client(h);
    const unknown = await c.get("/nope");
    expect(unknown).toMatchObject({ status: 404, type: expect.stringContaining("application/problem+json"), body: { type: "/problems/not-found" } });
    const unauth = await c.get("/me/bookings");
    expect(unauth.body).toMatchObject({ type: "/problems/unauthenticated", status: 401, requestId: unauth.requestId });
    const bad = await c.get("/catalog?from=2026-06-20");
    expect(bad.body).toMatchObject({ type: "/problems/validation-failed", fieldErrors: [{ path: "to", code: "required" }] });
  });
  it("регресія: зламане чи завелике JSON-тіло — problem+json з каталогу, а не 500 чи HTML", async () => {
    const send = (body: string) => fetch(`${h.url}/quotes`, { method: "POST", headers: { "content-type": "application/json" }, body });
    const broken = await send("{not json");
    expect(broken.status).toBe(400);
    expect(broken.headers.get("content-type")).toContain("application/problem+json");
    expect(await broken.json()).toMatchObject({ type: "/problems/validation-failed" });
    const huge = await send(JSON.stringify({ pad: "x".repeat(200_000) }));
    expect(huge.status).toBe(413);
    expect(huge.headers.get("content-type")).toContain("application/problem+json");
    expect(await huge.json()).toMatchObject({ type: "/problems/payload-too-large", status: 413 });
    expect(h.logs.filter((l) => l.msg === "unhandled error")).toEqual([]);
  });
  it("requestId з web повертається і потрапляє в кожен рядок логу", async () => {
    const r = await client(h).get("/catalog", "web-req-1");
    expect(r.requestId).toBe("web-req-1");
    // Рядок завершення запиту pino-http несе саме цей requestId (і збігається з req.id).
    expect(h.logs.some((l) => l.requestId === "web-req-1" && (l.req as { id?: string } | undefined)?.id === "web-req-1")).toBe(true);
    for (const line of h.logs) expect(typeof line.requestId).toBe("string");
    // Рівно одне поле requestId у рядку (без дублікатів ключів JSON).
    for (const raw of h.rawLogs) expect(raw.match(/"requestId":/g)).toHaveLength(1);
    expect(JSON.stringify(h.logs)).not.toContain("rental_session=");
    for (const line of h.logs) expect(line).not.toHaveProperty("hostname");
  });
});

describe("сесія і ролі", () => {
  it("зіпсований cookie сесії — 401, а не 500 (регресія: URIError у decodeURIComponent)", async () => {
    const res = await fetch(`${h.url}/auth/session`, { headers: { cookie: "rental_session=%E0%A4%A" } });
    expect(res.status).toBe(401);
  });
  it("вхід вибором користувача; клієнт не має доступу до пункту, співробітник — до броні", async () => {
    const c = client(h);
    expect((await c.login(OLENA)).body!.user.name).toBe("Олена Коваль");
    expect((await c.get("/auth/session")).body!.user.id).toBe(OLENA);
    expect((await c.get("/desk/today")).body).toMatchObject({ type: "/problems/forbidden" });
    const staff = client(h);
    await staff.login(KYIV_STAFF);
    expect((await staff.post("/bookings", bookingBody("2026-07-20T10:00", "2026-07-21T10:00"))).body).toMatchObject({ type: "/problems/forbidden" });
    expect((await staff.get("/desk/today")).body).toMatchObject({ date: "2026-06-15", timeZone: "Europe/Kyiv" });
    await c.post("/auth/logout");
    expect((await c.get("/auth/session")).status).toBe(401);
  });
});

describe("бронювання через HTTP", () => {
  it("нова бронь видна в каталозі одразу; задача й outbox несуть requestId", async () => {
    const c = client(h);
    await c.login(OLENA);
    const dates = "from=2026-08-01&to=2026-08-01";
    const before = (await c.get(`/catalog?locationId=${KYIV}&${dates}`)).body!.items.find((i: { modelId: string }) => i.modelId === CANOE).freeUnits;
    const r = await c.post("/bookings", bookingBody("2026-08-01T10:00", "2026-08-02T10:00"), "trace-1");
    expect(r.status).toBe(201);
    expect(r.body!.booking).toMatchObject({ status: "created", targetName: "Каное" });
    const after = (await c.get(`/catalog?locationId=${KYIV}&${dates}`)).body!.items.find((i: { modelId: string }) => i.modelId === CANOE).freeUnits;
    expect(after).toBe(before - 1);
    const outbox = (await pendingOutbox(h.db.db, new Date("2100-01-01T00:00:00Z"), 10_000)).find((o) => o.dedupeKey === `booking-created:${r.body!.booking.id}`);
    expect(outbox!.requestId).toBe("trace-1");
    const redis = createRedis(h.redis.getConnectionUrl());
    await redisReady(redis, 5_000);
    const jobs = await redis.keys(`${BULL_PREFIX}:${QUEUE_NAME}:*`);
    const datas = await Promise.all(jobs.filter((k) => /:[^:]+__/.test(k)).map((k) => redis.hget(k, "data")));
    expect(datas.filter((d) => d?.includes("trace-1")).length).toBeGreaterThanOrEqual(2);
    redis.disconnect();
  });

  it("50 одночасних броней останньої одиниці — рівно одна 201, решта — зрозумілий 409", async () => {
    // Каное в Києві одне; інтервал вільний.
    const clients = await Promise.all(Array.from({ length: 50 }, async (_, i) => {
      const c = client(h);
      await c.login(i % 2 ? OLENA : TARAS);
      return c;
    }));
    const results = await Promise.all(clients.map((c) => c.post("/bookings", bookingBody("2026-08-10T10:00", "2026-08-11T10:00"))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const refused = results.filter((r) => r.status !== 201);
    expect(refused).toHaveLength(49);
    for (const r of refused) expect(r.body).toMatchObject({ type: "/problems/unit-unavailable", status: 409, missing: [{ modelId: CANOE, required: 1, available: 0 }] });
  });

  it("повтор запиту з тим самим ключем не створює дубля", async () => {
    const c = client(h);
    await c.login(TARAS);
    const body = bookingBody("2026-08-15T10:00", "2026-08-16T10:00");
    const [a, b] = await Promise.all([c.post("/bookings", body), c.post("/bookings", body)]);
    expect(a.body!.booking.id).toBe(b.body!.booking.id);
    expect((await c.post("/bookings", { ...body, contact: { ...body.contact, name: "Інше" } })).body).toMatchObject({ type: "/problems/idempotency-conflict" });
  });

  it("місцевий час пункту: відповідь у ньому ж; неіснуючий час переходу на літній — помилка біля поля", async () => {
    const c = client(h);
    await c.login(OLENA);
    const ok = await c.post("/bookings", bookingBody("2026-09-05T10:00", "2026-09-06T10:00"));
    expect(ok.body!.booking.local).toEqual({ startsAt: "2026-09-05T10:00", endsAt: "2026-09-06T10:00", timeZone: "Europe/Kyiv" });
    expect(ok.body!.booking.interval.startsAt).toBe("2026-09-05T07:00:00.000Z");
    const gap = await c.post("/bookings", bookingBody("2027-03-28T03:30", "2027-03-29T10:00"));
    expect(gap.body).toMatchObject({ type: "/problems/validation-failed", fieldErrors: [{ path: "interval.startsAt", code: "invalid" }] });
  });

  it("бронювання працює при зупиненому Redis", async () => {
    const c = client(h);
    await c.login(OLENA);
    await h.redis.stop();
    const r = await c.post("/bookings", bookingBody("2026-08-25T10:00", "2026-08-26T10:00"));
    expect(r.status).toBe(201);
    expect((await c.get("/health")).body).toEqual({ status: "ok", redis: "down" });
    expect((await c.get(`/catalog?locationId=${KYIV}`)).status).toBe(200);
  });
});
