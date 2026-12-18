// Регресія: close() повертав керування до того, як з'єднання пулу справді закривались. Зупинка PostgreSQL одразу
// після нього обривала їх з 57P01, пул випускав 'error' без слухача, і Vitest завершувався з кодом 1.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/index.ts";
import { type TestDb, startPostgres } from "./containers.ts";

let t: TestDb;
beforeAll(async () => {
  t = await startPostgres();
}, 240_000);
afterAll(async () => t?.stop());

describe("createDb().close()", () => {
  it("завершується лише після того, як закрито сокет кожного з'єднання пулу", async () => {
    const handle = createDb({ url: t.url, maxConnections: 4 });
    const clients: pg.PoolClient[] = [];
    handle.pool.on("connect", (c) => clients.push(c));
    // Чотири одночасні запити відкривають чотири з'єднання; після них усі простоюють у пулі.
    await Promise.all(Array.from({ length: 4 }, () => handle.pool.query("select pg_sleep(0.05)")));
    expect(clients).toHaveLength(4);
    await handle.close();
    const sockets = clients.map((c) => (c as unknown as { connection: { stream: { destroyed: boolean } } }).connection.stream);
    expect(sockets.map((s) => s.destroyed)).toEqual([true, true, true, true]);
  });
});
