// requestId для кожного запиту: береться із заголовка web (якщо коректний) або генерується.
// Зберігається в AsyncLocalStorage, тож кожен рядок логу й кожна задача мають той самий requestId.
import { REQUEST_ID_HEADER } from "@rental/contracts";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

interface RequestStore {
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestStore>();
const VALID_ID = /^[A-Za-z0-9._-]{1,128}$/;

export const SYSTEM_REQUEST_ID = "system";

export const currentRequestId = (): string => storage.getStore()?.requestId ?? SYSTEM_REQUEST_ID;

export const requestIdOf = (req: Request): string => (req as Request & { id: string }).id;

export const requestContext = (req: Request, res: Response, next: NextFunction): void => {
  const incoming = req.header(REQUEST_ID_HEADER);
  const requestId = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
  (req as Request & { id: string }).id = requestId;
  res.setHeader(REQUEST_ID_HEADER, requestId);
  storage.run({ requestId }, next);
};
