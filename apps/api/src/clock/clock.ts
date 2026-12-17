// Модуль годинника api: єдине місце, де читається поточний час. Час подій рахує сервер.
export interface Clock {
  now: () => Date;
}

export const systemClock: Clock = { now: () => new Date() };
