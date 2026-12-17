import { describe, expect, it } from "vitest";
import { addDays } from "../src/lib/dates.ts";
import { formToObject, formValues } from "../src/lib/form-data.ts";
import { formatDate, formatLocal, formatMoney } from "../src/lib/format.ts";

describe("форматування", () => {
  it("гроші з цілих мінорних одиниць, без плаваючої точки", () => {
    expect(formatMoney(123_456_78, "UAH")).toBe("123 456,78 грн");
    expect(formatMoney(5, "PLN")).toBe("0,05 zł");
  });
  it("місцевий час і дати без конвертації поясів", () => {
    expect(formatLocal("2026-03-29T04:00")).toBe("29.03.2026 04:00");
    expect(formatDate("2026-12-31")).toBe("31.12.2026");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
  });
});

describe("FormData → об'єкт для схеми", () => {
  it("вкладені поля, порожні рядки — відсутні значення, службові поля пропускаються", () => {
    const fd = new FormData();
    fd.set("contact.name", " Олена ");
    fd.set("contact.email", "");
    fd.set("interval.startsAt", "2026-05-01T10:00");
    fd.set("$ACTION_ID_x", "1");
    expect(formToObject(fd)).toEqual({ contact: { name: " Олена ", email: undefined }, interval: { startsAt: "2026-05-01T10:00" } });
    expect(formValues(fd)).toEqual({ "contact.name": " Олена ", "contact.email": "", "interval.startsAt": "2026-05-01T10:00" });
  });
  it("регресія: ім'я поля не дістається прототипу об'єкта", () => {
    const fd = new FormData();
    for (const key of ["__proto__.polluted", "constructor.prototype.polluted", "a.__proto__.polluted", "prototype.polluted", "contact..x"]) fd.set(key, "yes");
    fd.set("toString", "x");
    fd.set("contact.name", "Олена");
    const obj = formToObject(fd);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty("polluted");
    expect(obj).toEqual({ toString: "x", contact: { name: "Олена" } });
  });
  it("поле-значення, а потім вкладене поле з тим самим іменем — без падіння", () => {
    const fd = new FormData();
    fd.set("a", "x");
    fd.append("a.b", "y");
    expect(formToObject(fd)).toEqual({ a: { b: "y" } });
  });
});
