// Регресійні тести серверного коду web: відповіді API підставляються через fetch.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
  headers: async () => ({ get: () => "req-1" }),
}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, updateTag: () => undefined, refresh: () => undefined }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));
// Рядки логу web: requestId і поля кожного рядка.
const logLines: { requestId: string; fields: Record<string, unknown>; msg: string }[] = [];
vi.mock("../src/lib/logger.ts", () => {
  const make = (requestId: string, bound: Record<string, unknown>) => {
    const write = (fields: Record<string, unknown>, msg: string) => logLines.push({ requestId, fields: { ...bound, ...fields }, msg });
    return { child: (more: Record<string, unknown>) => make(requestId, { ...bound, ...more }), info: write, error: write };
  };
  return { requestLogger: (requestId: string) => make(requestId, {}) };
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const problem = (status: number, slug: string) => json(status, { type: `/problems/${slug}`, title: "x", status, requestId: "r" });
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  vi.stubEnv("COOKIE_SECURE", "false");
  vi.stubEnv("LOG_LEVEL", "silent");
  logLines.length = 0;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("клієнт API: будь-яка відмова — явна помилка, а не виняток", () => {
  it.each([
    ["мережевий збій", () => Promise.reject(new TypeError("fetch failed"))],
    ["HTML 502 від проксі", async () => new Response("<html>Bad gateway</html>", { status: 502 })],
    ["відповідь не за контрактом", async () => json(200, { nope: true })],
  ])("%s → service-unavailable", async (_, impl) => {
    fetchMock.mockImplementation(impl);
    const { api } = await import("../src/lib/api.ts");
    const { ROUTES } = await import("@rental/contracts");
    const r = await api(ROUTES.myBookings);
    expect(r).toMatchObject({ ok: false, problem: { type: "/problems/service-unavailable", status: 503, requestId: "req-1" } });
  });
});

describe("логи web (регресія: у web не було рядків з requestId)", () => {
  it("кожен виклик API — рядок з requestId і шаблоном маршруту, без id і query", async () => {
    const { api } = await import("../src/lib/api.ts");
    const { ROUTES } = await import("@rental/contracts");
    const id = randomUUID();
    fetchMock.mockResolvedValueOnce(problem(404, "not-found"));
    await api(ROUTES.cancellationQuote, { params: { id } });
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await api(ROUTES.myBookings);
    expect(logLines.map((l) => [l.requestId, l.msg, l.fields.route, l.fields.status])).toEqual([
      ["req-1", "api call", ROUTES.cancellationQuote.path, 404],
      ["req-1", "api unavailable", ROUTES.myBookings.path, undefined],
    ]);
    expect(JSON.stringify(logLines)).not.toContain(id);
  });
});

describe("регресія: заповнення кешу простежується", () => {
  it("кожне заповнення кешу — власний requestId у заголовку до api й у лозі web", async () => {
    const { publicApiResult } = await import("../src/lib/api.ts");
    const { ROUTES } = await import("@rental/contracts");
    fetchMock.mockImplementation(async () => problem(404, "not-found"));
    await publicApiResult(ROUTES.getModel, { params: { id: randomUUID() } });
    await publicApiResult(ROUTES.getModel, { params: { id: randomUUID() } });
    const sent = fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get("x-request-id"));
    expect(sent).toEqual([expect.stringMatching(/^web-cache-[0-9a-f-]{36}$/), expect.stringMatching(/^web-cache-[0-9a-f-]{36}$/)]);
    expect(sent[0]).not.toBe(sent[1]);
    expect(logLines.map((l) => l.requestId)).toEqual(sent);
  });
});

describe("модель: кешується лише справжній 404", () => {
  it("404 → null, 503 → виняток (не потрапляє в кеш як «не знайдено»)", async () => {
    const { cachedModel } = await import("../src/lib/catalog-data.ts");
    fetchMock.mockResolvedValueOnce(problem(404, "not-found"));
    expect(await cachedModel(randomUUID())).toBeNull();
    fetchMock.mockResolvedValueOnce(problem(503, "service-unavailable"));
    await expect(cachedModel(randomUUID())).rejects.toThrow();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(cachedModel(randomUUID())).rejects.toThrow();
  });
});

describe("сесія: «не увійшли» — лише 401", () => {
  it("401 → null, інший збій → виняток", async () => {
    const { currentUser } = await import("../src/lib/session.ts");
    fetchMock.mockResolvedValueOnce(problem(401, "unauthenticated"));
    expect(await currentUser()).toBeNull();
    fetchMock.mockResolvedValueOnce(problem(500, "internal"));
    await expect(currentUser()).rejects.toThrow();
  });
});

describe("ключі ідемпотентності форм", () => {
  it("запис у чергу йде з власним ключем (waitlistKey), а не з ключем броні", async () => {
    const { joinWaitlistAction } = await import("../src/actions/booking-actions.ts");
    const { idleState } = await import("../src/lib/action-state.ts");
    const fd = new FormData();
    const bookingKey = randomUUID();
    const waitKey = randomUUID();
    for (const [k, v] of Object.entries({
      idempotencyKey: bookingKey, waitlistKey: waitKey, locationId: randomUUID(), "target.kind": "model", "target.modelId": randomUUID(),
      "interval.startsAt": "2027-08-10T10:00", "interval.endsAt": "2027-08-11T10:00",
      "contact.name": "Олена", "contact.phone": "+380671234567", "contact.email": "olena@example.com",
    })) fd.set(k, v);
    fetchMock.mockResolvedValueOnce(problem(409, "already-on-waitlist"));
    const state = await joinWaitlistAction(idleState(), fd);
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)).idempotencyKey).toBe(waitKey);
    expect(state.problem).toBe("already-on-waitlist");
  });
});

describe("регресія: підсумок до бронювання", () => {
  it("intent=preview рахує ціну без створення броні; без intent-поля в запиті API", async () => {
    const { createBookingAction } = await import("../src/actions/booking-actions.ts");
    const { idleState } = await import("../src/lib/action-state.ts");
    const { ROUTES } = await import("@rental/contracts");
    const fd = new FormData();
    for (const [k, v] of Object.entries({
      intent: "preview", idempotencyKey: randomUUID(), waitlistKey: randomUUID(), locationId: randomUUID(), "target.kind": "model", "target.modelId": randomUUID(),
      "interval.startsAt": "2027-08-10T10:00", "interval.endsAt": "2027-08-11T10:00",
      "contact.name": "Олена", "contact.phone": "+380671234567", "contact.email": "olena@example.com",
    })) fd.set(k, v);
    fetchMock.mockResolvedValueOnce(problem(404, "not-found"));
    const state = await createBookingAction(idleState(), fd);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`http://api.test${ROUTES.quote.path}`);
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["interval", "locationId", "target"]);
    expect(state.problem).toBe("not-found");
  });
});
