// Усі рядки інтерфейсу — у uk.json: кожен ключ t("…") у коді існує, і кожне значення enum з contracts має текст.
import { BookingStatus, Category, Currency, FieldErrorCode, NotificationKind, PenaltyKind, ProblemSlug } from "@rental/contracts";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import messages from "../messages/uk.json";
import { t } from "../src/lib/i18n.ts";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : /\.tsx?$/.test(f) ? [join(dir, f)] : []));

const has = (key: string) => key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages) !== undefined;

describe("uk.json", () => {
  it("кожен літеральний ключ t(\"…\") існує", () => {
    const missing: string[] = [];
    for (const file of files(join(import.meta.dirname, "../src"))) {
      for (const [, key] of readFileSync(file, "utf8").matchAll(/\bt\("([a-zA-Z0-9.-]+)"/g)) if (!has(key!)) missing.push(`${file}: ${key}`);
    }
    expect(missing).toEqual([]);
  });

  it.each([
    ["status", BookingStatus.options], ["categories", Category.options], ["problems", ProblemSlug.options], ["fields", FieldErrorCode.options],
    ["penaltyKinds", PenaltyKind.options], ["notifications.kinds", NotificationKind.options], ["currency", Currency.options],
  ] as const)("кожне значення enum має текст: %s", (prefix, values) => {
    expect(values.filter((v) => !has(`${prefix}.${v}`))).toEqual([]);
  });

  it("t() підставляє параметри і падає на відсутньому параметрі", () => {
    expect(t("catalog.free", { free: 1, total: 2 })).toBe("Вільно 1 з 2");
    expect(() => t("catalog.free", { free: 1 })).toThrow();
  });
});
