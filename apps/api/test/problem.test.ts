// Регресія: ProblemFilter логував повний err з помилки бази, а її повідомлення містить параметри запиту (контакти).
import { describe, expect, it } from "vitest";
import { safeErrorFields } from "../src/http/problem.ts";

describe("лог необробленої помилки без персональних даних", () => {
  it("помилка драйвера бази: лише тип, код, обмеження й стек — без повідомлення з параметрами", () => {
    const err = new Error('Failed query: insert into "bookings" ... params: Олена,+380671234567,olena@example.com', {
      cause: Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505", constraint: "bookings_user_idempotency_uq" }),
    });
    const fields = safeErrorFields(err);
    expect(fields).toMatchObject({ type: "Error", pgCode: "23505", constraint: "bookings_user_idempotency_uq" });
    const text = JSON.stringify(fields);
    for (const pii of ["olena@example.com", "+380671234567", "Олена", "Failed query"]) expect(text).not.toContain(pii);
  });
  it("не Error — лише тип", () => {
    expect(safeErrorFields("boom")).toEqual({ type: "string" });
  });
});
