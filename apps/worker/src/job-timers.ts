// Відкладені дії, що виникають у самому воркері (наприклад, спливання пропозиції, яку створив воркер).
// Задачі в BullMQ ставить лише api, тож воркер тримає таймер у процесі. Таймер лише прискорює дію:
// його втрату (перезапуск воркера) покриває звірка з PostgreSQL, а дії умовні, тож подвійний запуск
// (таймер і звірка, кілька копій воркера) нічого не дублює. Регресія: пропозиція, створена воркером,
// закривалась лише звіркою — до інтервалу звірки пізніше за expires_at.
import type { ScheduledJob } from "@rental/db";
import type { Clock } from "./clock/clock.ts";

/** Довші затримки не тримаємо в пам'яті: їх виконає звірка (і setTimeout не приймає понад ~24,8 доби). */
export const MAX_TIMER_DELAY_MS = 24 * 60 * 60 * 1_000;

export interface JobTimers {
  schedule: (job: ScheduledJob, requestId: string) => void;
  /** Скасувати заплановані й дочекатися тих, що вже виконуються. */
  stop: () => Promise<void>;
  readonly size: number;
}

export const createJobTimers = (
  run: (job: ScheduledJob, requestId: string) => Promise<void>,
  clock: Clock,
  onError: (err: unknown, job: ScheduledJob) => void,
): JobTimers => {
  const timers = new Map<string, NodeJS.Timeout>();
  const running = new Set<Promise<void>>();
  let stopped = false;
  return {
    schedule: (job, requestId) => {
      const id = `${job.name}:${job.key}`;
      const delay = Math.max(0, job.runAt.getTime() - clock.now().getTime());
      if (stopped || timers.has(id) || delay > MAX_TIMER_DELAY_MS) return;
      const timer = setTimeout(() => {
        timers.delete(id);
        const p = run(job, requestId).catch((err: unknown) => onError(err, job)).finally(() => running.delete(p));
        running.add(p);
      }, delay);
      timer.unref();
      timers.set(id, timer);
    },
    stop: async () => {
      stopped = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      await Promise.all(running);
    },
    get size() {
      return timers.size;
    },
  };
};
