// Регресія: помилка одного запису не зупиняє звірку — решта виконується, помилку видно в лозі.
import { describe, expect, it, vi } from "vitest";

const cancelled: string[] = [];
vi.mock("@rental/db", () => ({
  dueAutoCancel: async () => [{ id: "bad", requestId: "r1" }, { id: "good", requestId: "r2" }],
  dueNoShow: async () => [], dueOfferExpiry: async () => [], overdueIssued: async () => [], waitedModels: async () => [], dueAtRisk: async () => [],
  pendingOutbox: async () => [],
  autoCancelUnconfirmed: async (_ctx: unknown, id: string) => {
    if (id === "bad") throw new Error("boom");
    cancelled.push(id);
    return { notifications: [{ kind: "booking-auto-cancelled" }], jobs: [], released: [], invalidate: [] };
  },
  deliverNotification: async () => true,
}));

describe("звірка", () => {
  it("зламаний запис логуються як error, наступні виконуються", async () => {
    const { reconcileOnce } = await import("../src/reconciler.ts");
    const errors: unknown[] = [];
    const logger = { info: () => undefined, error: (o: unknown) => errors.push(o) };
    const report = await reconcileOnce({ db: {} as never, clock: { now: () => new Date("2026-06-01T00:00:00Z") }, logger: logger as never }, { batch: 10, outboxGraceSeconds: 0 });
    expect(cancelled).toEqual(["good"]);
    expect(report.autoCancelled).toBe(1);
    expect(errors).toEqual([expect.objectContaining({ kind: "auto-cancel", id: "bad", err: "boom" })]);
  });
});
