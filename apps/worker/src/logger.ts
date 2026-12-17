// pino у JSON; requestId — у кожному рядку: з даних задачі або з рядка бази, з якого відновлюється дія.
import { AsyncLocalStorage } from "node:async_hooks";
import { type DestinationStream, type Logger, pino } from "pino";

const storage = new AsyncLocalStorage<{ requestId: string }>();

export const SYSTEM_REQUEST_ID = "system";

export const withRequestId = <T>(requestId: string, fn: () => Promise<T>): Promise<T> => storage.run({ requestId }, fn);

export const createLogger = (level: string, stream?: DestinationStream): Logger =>
  pino(
    {
      level,
      base: { service: "worker" },
      mixin: () => ({ requestId: storage.getStore()?.requestId ?? SYSTEM_REQUEST_ID }),
    },
    stream,
  );
