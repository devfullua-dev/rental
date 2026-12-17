// Невалідна задача падає остаточно одразу, без повторів (регресія: ZodError повторювався 8 разів).
import { UnrecoverableError } from "bullmq";
import { describe, expect, it } from "vitest";
import { type HandlerDeps, runJob } from "../src/handlers.ts";
import { createLogger } from "../src/logger.ts";

// Невалідні дані відхиляються до будь-якого звернення до бази.
const deps = { db: undefined, clock: { now: () => new Date("2026-06-01T00:00:00Z") }, logger: createLogger("silent") } as unknown as HandlerDeps;

describe("невалідні задачі", () => {
  it.each([
    ["невідоме ім'я", "booking.unknown", { bookingId: "6f1c1b7e-8a4b-4c39-9a51-3b7f2a9d1e01", requestId: "r" }],
    ["невалідні дані", "booking.mark-no-show", { bookingId: "nope", requestId: "r" }],
    ["бракує requestId", "booking.handle-overdue", { bookingId: "6f1c1b7e-8a4b-4c39-9a51-3b7f2a9d1e01" }],
  ])("%s → UnrecoverableError", async (_, name, data) => {
    await expect(runJob(deps, name, data)).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
