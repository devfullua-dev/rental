import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { validFilters } from "../src/lib/catalog-filters.ts";

describe("фільтри каталогу", () => {
  it("некоректні дати не скидають пункт і категорію", () => {
    const locationId = randomUUID();
    const r = validFilters({ locationId, category: "boats", from: "2026-06-20" });
    expect(r.query).toEqual({ locationId, category: "boats" });
    expect(Object.keys(r.errors)).toContain("to");
  });
  it("некоректний пункт відкидається, решта лишається", () => {
    const r = validFilters({ locationId: "nope", category: "boats", from: "2026-06-20", to: "2026-06-21" });
    expect(r.query).toEqual({ category: "boats", from: "2026-06-20", to: "2026-06-21" });
  });
  it("коректні фільтри — без змін", () => {
    expect(validFilters({ category: "tents" })).toEqual({ query: { category: "tents" }, errors: {} });
  });
});
