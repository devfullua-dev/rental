// Регресія: бронь скидала тег catalog, а він висів і на календарях доступності всіх моделей.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const tagsOf = new Map<string, string[]>();
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => unknown, keyParts: string[], options: { tags: string[] }) => {
    tagsOf.set(keyParts.join("|"), options.tags);
    return fn;
  },
}));
vi.mock("../src/lib/api.ts", () => ({ publicApi: async () => ({}), publicApiResult: async () => ({ ok: true, data: {} }) }));

const LOC = "5eed0001-0000-4000-8000-000000000001";
const BOOKED = "5eed0002-0000-4000-8000-000000000001";
const OTHER = "5eed0002-0000-4000-8000-000000000002";

describe("теги кешу Next.js", () => {
  it("бронь скидає календар лише своєї моделі, а не календарі всіх моделей", async () => {
    const { cachedAvailability, cachedCatalog } = await import("../src/lib/catalog-data.ts");
    const { bookingTags } = await import("../src/lib/tags.ts");
    await cachedAvailability(BOOKED, LOC);
    await cachedAvailability(OTHER, LOC);
    await cachedCatalog(undefined, undefined);
    const dropped = new Set(bookingTags({ locationId: LOC, items: [{ modelId: BOOKED }] }));
    const hit = (key: string) => tagsOf.get(key)!.some((t) => dropped.has(t));
    expect(hit(`availability|${BOOKED}|${LOC}`)).toBe(true);
    expect(hit("catalog||")).toBe(true);
    expect(hit(`availability|${OTHER}|${LOC}`)).toBe(false);
  });
});
