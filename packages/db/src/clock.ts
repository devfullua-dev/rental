// Модуль годинника пакета db: єдине місце, де читається поточний час (для CLI сиду).
export const systemNow = (): Date => new Date();
