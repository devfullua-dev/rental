// Модуль годинника воркера: єдине місце, де читається поточний час.
export interface Clock {
  now: () => Date;
}

export const systemClock: Clock = { now: () => new Date() };
