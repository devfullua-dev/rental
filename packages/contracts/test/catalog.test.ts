import { describe, expect, it } from "vitest";
import { CatalogQuery, QuoteRequest, Tariff, toFieldErrors } from "../src/index.ts";

const id = "6f1c1b7e-8a4b-4c39-9a51-3b7f2a9d1e01";

describe("CatalogQuery", () => {
  it("порожні фільтри — це явне «без фільтра»", () => {
    expect(CatalogQuery.parse({})).toEqual({});
  });
  it("дати лише парою", () => {
    const r = CatalogQuery.safeParse({ from: "2026-05-01" });
    expect(toFieldErrors(r.error!)).toEqual([{ path: "to", code: "required" }]);
  });
  it("to не раніше from", () => {
    const r = CatalogQuery.safeParse({ from: "2026-05-02", to: "2026-05-01" });
    expect(toFieldErrors(r.error!)).toEqual([{ path: "to", code: "interval-order" }]);
  });
  it("невідомий параметр — помилка, а не ігнор", () => {
    expect(CatalogQuery.safeParse({ sort: "price" }).success).toBe(false);
  });
});

describe("Tariff", () => {
  it("коефіцієнт вихідних — ціле число відсотків", () => {
    const base = { currency: "PLN", day1: 5000, days2to6: 4500, days7plus: 4000, deposit: 20000, lateFeePerHour: 500, maintenanceMinutes: 180 };
    expect(Tariff.safeParse({ ...base, weekendPercent: 125 }).success).toBe(true);
    expect(Tariff.safeParse({ ...base, weekendPercent: 1.25 }).success).toBe(false);
  });
});

describe("QuoteRequest", () => {
  it("помилка інтервалу прив'язана до поля", () => {
    const r = QuoteRequest.safeParse({
      locationId: id,
      target: { kind: "model", modelId: id },
      interval: { startsAt: "2026-05-02T12:00:00Z", endsAt: "2026-05-01T12:00:00Z" },
    });
    expect(toFieldErrors(r.error!)).toEqual([{ path: "interval.endsAt", code: "interval-order" }]);
  });
});
