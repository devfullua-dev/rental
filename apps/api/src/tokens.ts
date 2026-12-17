// Токени DI. Залежності передаються явно через @Inject — метадані типів не потрібні.
export const CONFIG = Symbol("CONFIG");
export const CLOCK = Symbol("CLOCK");
export const DB = Symbol("DB");
export const REDIS = Symbol("REDIS");
export const CACHE = Symbol("CACHE");
export const QUEUE = Symbol("QUEUE");
export const ID_GENERATOR = Symbol("ID_GENERATOR");
