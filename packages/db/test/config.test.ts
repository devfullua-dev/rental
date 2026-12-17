// Регресія: без SEED_ANCHOR сід рахувався від годинника — щоразу інші дані, хоча ТЗ вимагає детермінований сід.
import { describe, expect, it } from "vitest";
import { loadDbCliConfig } from "../src/config.ts";

const DATABASE_URL = "postgres://rental:x@localhost:5432/rental";

describe("конфігурація сиду", () => {
  it.each(["if-empty", "reset"])("SEED_MODE=%s без SEED_ANCHOR — явна помилка", (mode) => {
    expect(() => loadDbCliConfig({ DATABASE_URL, SEED_MODE: mode })).toThrow(/SEED_ANCHOR/);
  });
  it("з якорем — ок; skip якоря не потребує", () => {
    expect(loadDbCliConfig({ DATABASE_URL, SEED_MODE: "if-empty", SEED_ANCHOR: "2026-06-15T10:00:00Z" }).SEED_ANCHOR).toBe("2026-06-15T10:00:00Z");
    expect(loadDbCliConfig({ DATABASE_URL, SEED_MODE: "skip" }).SEED_MODE).toBe("skip");
  });
});
