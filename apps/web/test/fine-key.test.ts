// Регресія: після успішного штрафу форма отримує новий ключ ідемпотентності.
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ updateTag: () => undefined, refresh: () => undefined }));
const sent: unknown[] = [];
vi.mock("../src/lib/api.ts", () => ({
  api: async (_route: unknown, input: { body: unknown }) => {
    sent.push(input.body);
    return { ok: true, data: { booking: { id: "b" } }, setCookie: [] };
  },
}));

describe("штраф", () => {
  it("успіх повертає новий ключ; другий штраф іде з ним, а не з першим", async () => {
    const { fineAction } = await import("../src/actions/desk-actions.ts");
    const { idleState } = await import("../src/lib/action-state.ts");
    const first = randomUUID();
    const form = (key: string, amount: string) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries({ idempotencyKey: key, bookingId: "5eed0004-0000-4000-8000-000000000001", kind: "damage", amountMinor: amount })) fd.set(k, v);
      return fd;
    };
    const s1 = await fineAction(idleState(), form(first, "200,50"));
    expect(s1.status).toBe("success");
    const next = s1.values.idempotencyKey!;
    expect(next).toMatch(/^[0-9a-f-]{36}$/);
    expect(next).not.toBe(first);
    await fineAction(s1, form(next, "50"));
    expect(sent).toEqual([
      { idempotencyKey: first, bookingId: "5eed0004-0000-4000-8000-000000000001", kind: "damage", amountMinor: 20_050 },
      { idempotencyKey: next, bookingId: "5eed0004-0000-4000-8000-000000000001", kind: "damage", amountMinor: 5_000 },
    ]);
  });
});
