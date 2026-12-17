// Дані детермінованого сиду (packages/db/src/seed/reference-data.ts), потрібні тестам: id, імена, тарифи.
// web не імпортує db (межа ТЗ), тому значення продубльовано тут; сід однаковий при кожному запуску.

const sid = (group: number, n: number): string => `5eed${String(group).padStart(4, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;

export interface SeedUser {
  name: string;
  role: "client" | "staff";
}

export const CLIENTS = {
  olena: { name: "Олена Коваль", role: "client" },
  taras: { name: "Тарас Мельник", role: "client" },
  maria: { name: "Марія Новак", role: "client" },
} as const satisfies Record<string, SeedUser>;

export const MODELS = {
  tent4: { id: sid(2, 2), name: "Намет чотиримісний" },
  mtb: { id: sid(2, 8), name: "Гірський велосипед" },
  city: { id: sid(2, 9), name: "Міський велосипед" },
  kids: { id: sid(2, 10), name: "Дитячий велосипед" },
  sleeping: { id: sid(2, 11), name: "Спальник" },
} as const;

export const KAYAK_KIT = { id: sid(3, 1), name: "Байдарка на двох" } as const;

export interface SeedLocation {
  id: string;
  name: "Київ" | "Варшава";
  timeZone: "Europe/Kyiv" | "Europe/Warsaw";
  currency: "UAH" | "PLN";
  staff: SeedUser;
  /** У Варшаві ціни в злотих = гривні / 10: множник гривень сиду → мінорні одиниці пункту. */
  minorPerHryvnia: number;
  /**
   * Номер проєкту Playwright (кожен проєкт працює у своєму пункті). Зсуває дні й години броней,
   * щоб у двох проєктів не було однакових інтервалів: картки в «Моїх бронях» шукаються за інтервалом.
   */
  slot: 0 | 1;
}

export const LOCATIONS: readonly SeedLocation[] = [
  { id: sid(1, 1), name: "Київ", timeZone: "Europe/Kyiv", currency: "UAH", staff: { name: "Іван Петренко (Київ)", role: "staff" }, minorPerHryvnia: 100, slot: 0 },
  { id: sid(1, 2), name: "Варшава", timeZone: "Europe/Warsaw", currency: "PLN", staff: { name: "Anna Wiśniewska (Warszawa)", role: "staff" }, minorPerHryvnia: 10, slot: 1 },
];

/**
 * Комплект «Байдарка на двох» = байдарка + 2 весла + 2 жилети (у гривнях сиду).
 * Застава: 3000 + 2×300 + 2×250 = 4100. Штраф за почату годину: 100 + 2×10 + 2×10 = 140.
 */
export const KAYAK_KIT_TARIFF = { depositHryvnias: 4_100, lateFeePerHourHryvnias: 140 } as const;

/** Гірський велосипед, ставка 7+ діб і коефіцієнт вихідних (у гривнях сиду). */
export const MTB_TARIFF = { days7plusHryvnias: 320, weekendPercent: 115 } as const;
