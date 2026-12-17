// Регресія: api і worker логували повний err з помилки бази, а її повідомлення містить параметри запиту (контакти).
import { describe, expect, it } from "vitest";
import { safeErrorFields } from "../src/safe-error.ts";

const PII = ["olena@example.com", "+380671234567", "Олена", "Failed query"];

describe("лог помилки без персональних даних", () => {
  it("обгортка Drizzle з помилкою драйвера: тип, код, обмеження й стек — без повідомлення з параметрами", () => {
    const err = new Error('Failed query: insert into "bookings" ...\nparams: Олена,+380671234567,olena@example.com', {
      cause: Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505", constraint: "bookings_user_idempotency_uq" }),
    });
    const fields = safeErrorFields(err);
    expect(fields).toMatchObject({ type: "Error", pgCode: "23505", constraint: "bookings_user_idempotency_uq" });
    expect(fields).not.toHaveProperty("message");
    for (const pii of PII) expect(JSON.stringify(fields)).not.toContain(pii);
  });
  it("помилка драйвера без обгортки — теж без повідомлення", () => {
    const fields = safeErrorFields(Object.assign(new Error('invalid input syntax for type uuid: "olena@example.com"'), { code: "22P02" }));
    expect(fields).toMatchObject({ pgCode: "22P02" });
    expect(JSON.stringify(fields)).not.toContain("olena@example.com");
  });
  it("помилка коду (не бази) зберігає повідомлення; мережевий код не плутається з кодом PostgreSQL", () => {
    expect(safeErrorFields(Object.assign(new Error("redis: timeout"), { code: "ECONNREFUSED" }))).toMatchObject({ type: "Error", message: "redis: timeout" });
  });
  it("не Error — лише тип", () => {
    expect(safeErrorFields("boom")).toEqual({ type: "string" });
  });
});
