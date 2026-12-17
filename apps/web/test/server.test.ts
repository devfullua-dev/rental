// Регресійні тести серверного коду web: відповіді API підставляються через fetch.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
  headers: async () => ({ get: () => "req-1" }),
}));
vi.mock("next/cache", () => ({ cacheLife: () => undefined, cacheTag: () => undefined, updateTag: () => undefined, refresh: () => undefined }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const problem = (status: number, slug: string) => json(status, { type: `/problems/${slug}`, title: "x", status, requestId: "r" });
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  vi.stubEnv("COOKIE_SECURE", "false");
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
