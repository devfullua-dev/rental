// Liveness web для healthcheck контейнера: 200 без звернення до API і без кешування проксі.
import { describe, expect, it } from "vitest";
import { GET } from "../src/app/healthz/route.ts";

describe("GET /healthz", () => {
  it("відповідає 200 і не кешується", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
