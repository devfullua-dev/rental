// Модуль годинника: єдине місце, де читається поточний час. Спільний для db (CLI сиду), api і worker.
export interface Clock {
  now: () => Date;
}

export const systemClock: Clock = { now: () => new Date() };
export const systemNow = (): Date => systemClock.now();
