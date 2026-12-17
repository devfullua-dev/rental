// Регресія: пропозиція, створена воркером, закривалась лише звіркою — тепер таймер у процесі на expires_at.
import type { ScheduledJob } from "@rental/db";
import { describe, expect, it } from "vitest";
import { type HandlerDeps, applyEffects } from "../src/handlers.ts";
import { MAX_TIMER_DELAY_MS, createJobTimers } from "../src/job-timers.ts";
import { createLogger } from "../src/logger.ts";

const NOW = new Date("2026-06-01T00:00:00Z");
const clock = { now: () => NOW };
const job = (key: string, runAt: Date): ScheduledJob => ({ name: "waitlist.expire-offer", key, data: { offerId: key }, runAt });

describe("таймери відкладених дій воркера", () => {
  it("строк настав — дія виконується з requestId, яким її створено", async () => {
    let done!: (v: [ScheduledJob, string]) => void;
    const ran = new Promise<[ScheduledJob, string]>((r) => { done = r; });
    const timers = createJobTimers(async (j, requestId) => done([j, requestId]), clock, () => undefined);
    timers.schedule(job("o1", NOW), "trace-1");
    expect(await ran).toEqual([job("o1", NOW), "trace-1"]);
    await timers.stop();
  });

  it("та сама дія двічі — один таймер; зупинка скасовує заплановані; надто далека — лишається звірці", async () => {
    const runs: string[] = [];
    const timers = createJobTimers(async (j) => { runs.push(j.key); }, clock, () => undefined);
    const later = new Date(NOW.getTime() + 30 * 60_000);
    timers.schedule(job("o2", later), "r");
    timers.schedule(job("o2", later), "r");
    timers.schedule(job("far", new Date(NOW.getTime() + MAX_TIMER_DELAY_MS + 1)), "r");
    expect(timers.size).toBe(1);
    await timers.stop();
    expect(timers.size).toBe(0);
    timers.schedule(job("o3", NOW), "r");
    expect(timers.size).toBe(0);
    expect(runs).toEqual([]);
  });

  it("збій дії видно в onError, а не губиться", async () => {
    let report!: (v: unknown) => void;
    const failed = new Promise((r) => { report = r; });
    const timers = createJobTimers(async () => { throw new Error("boom"); }, clock, (err) => report(err));
    timers.schedule(job("o4", NOW), "r");
    expect(await failed).toMatchObject({ message: "boom" });
    await timers.stop();
  });

  it("ефект потоку з відкладеною дією потрапляє в таймери воркера", async () => {
    const scheduled: [ScheduledJob, string][] = [];
    const deps = { db: undefined, clock, logger: createLogger("silent"), timers: { schedule: (j: ScheduledJob, r: string) => scheduled.push([j, r]) } } as unknown as HandlerDeps;
    await applyEffects(deps, { notifications: [], jobs: [job("o5", NOW)], released: [], invalidate: [] }, "trace-5");
    expect(scheduled).toEqual([[job("o5", NOW), "trace-5"]]);
  });
});
