// Усі рядки інтерфейсу — у messages/uk.json. Ключі типізовані: неіснуючий ключ — помилка компіляції.
import messages from "../../messages/uk.json";

type Paths<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Paths<T[K], `${P}${K}.`>;
}[keyof T & string];

export type MessageKey = Paths<typeof messages>;

export const t = (key: MessageKey, params: Record<string, string | number> = {}): string => {
  let value: unknown = messages;
  for (const part of key.split(".")) value = (value as Record<string, unknown>)[part];
  if (typeof value !== "string") throw new Error(`i18n: немає рядка ${key}`);
  return value.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (!(name in params)) throw new Error(`i18n: ${key} — бракує параметра ${name}`);
    return String(params[name]);
  });
};
