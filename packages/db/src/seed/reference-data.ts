// Довідкові дані сиду: 2 пункти, 12 моделей, ~60 одиниць, 3 комплекти, 5 користувачів. Id детерміновані.
import type { Category } from "@rental/contracts";

export const sid = (group: number, n: number): string =>
  `5eed${String(group).padStart(4, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const LOCATIONS = [
  { id: sid(1, 1), name: "Київ", timeZone: "Europe/Kyiv" as const, currency: "UAH" as const },
  { id: sid(1, 2), name: "Варшава", timeZone: "Europe/Warsaw" as const, currency: "PLN" as const },
];

interface ModelSeed {
  key: string;
  name: string;
  category: Category;
  description: string;
  /** Ставки за добу: [1 доба, 2–6, 7+] у гривнях (копійки = ×100); у Варшаві — злоті = /10. */
  rates: [number, number, number];
  weekendPercent: number;
  /** Цілі гривні; у мінорні одиниці переводиться при вставці. */
  depositHryvnias: number;
  lateFeePerHour: number;
  maintenanceMinutes: number;
  units: [kyiv: number, warsaw: number];
}

export const MODELS: (ModelSeed & { id: string })[] = ([
  { key: "tent2", name: "Намет двомісний", category: "tents", description: "Легкий намет для двох, 2,4 кг.", rates: [400, 350, 300], weekendPercent: 120, depositHryvnias: 2_000, lateFeePerHour: 40, maintenanceMinutes: 120, units: [2, 2] },
  { key: "tent4", name: "Намет чотиримісний", category: "tents", description: "Сімейний намет з тамбуром.", rates: [600, 520, 450], weekendPercent: 120, depositHryvnias: 3_000, lateFeePerHour: 60, maintenanceMinutes: 120, units: [1, 1] },
  { key: "kayak", name: "Байдарка двомісна", category: "boats", description: "Каркасна байдарка для річок і озер.", rates: [800, 700, 600], weekendPercent: 125, depositHryvnias: 3_000, lateFeePerHour: 100, maintenanceMinutes: 180, units: [2, 2] },
  { key: "canoe", name: "Каное", category: "boats", description: "Стійке каное на трьох.", rates: [900, 800, 700], weekendPercent: 125, depositHryvnias: 4_000, lateFeePerHour: 110, maintenanceMinutes: 180, units: [1, 1] },
  { key: "sup", name: "SUP-дошка", category: "boats", description: "Надувна дошка з веслом.", rates: [500, 430, 380], weekendPercent: 130, depositHryvnias: 2_500, lateFeePerHour: 60, maintenanceMinutes: 60, units: [2, 2] },
  { key: "paddle", name: "Весло", category: "water-safety", description: "Двоперое весло, 220 см.", rates: [60, 50, 40], weekendPercent: 100, depositHryvnias: 300, lateFeePerHour: 10, maintenanceMinutes: 30, units: [5, 5] },
  { key: "vest", name: "Рятувальний жилет", category: "water-safety", description: "Жилет до 100 кг.", rates: [50, 40, 35], weekendPercent: 100, depositHryvnias: 250, lateFeePerHour: 10, maintenanceMinutes: 30, units: [5, 5] },
  { key: "mtb", name: "Гірський велосипед", category: "bikes", description: "Хардтейл 29\", 18 швидкостей.", rates: [450, 380, 320], weekendPercent: 115, depositHryvnias: 5_000, lateFeePerHour: 60, maintenanceMinutes: 90, units: [2, 2] },
  { key: "city", name: "Міський велосипед", category: "bikes", description: "Комфортний велосипед з кошиком.", rates: [300, 260, 220], weekendPercent: 115, depositHryvnias: 3_000, lateFeePerHour: 40, maintenanceMinutes: 60, units: [2, 2] },
  { key: "kids", name: "Дитячий велосипед", category: "bikes", description: "Колеса 20\", для 6–9 років.", rates: [200, 170, 150], weekendPercent: 110, depositHryvnias: 1_500, lateFeePerHour: 30, maintenanceMinutes: 60, units: [1, 1] },
  { key: "sleeping", name: "Спальник", category: "camping", description: "Комфорт до +2 °C.", rates: [120, 100, 80], weekendPercent: 100, depositHryvnias: 800, lateFeePerHour: 15, maintenanceMinutes: 240, units: [3, 3] },
  { key: "backpack", name: "Рюкзак 60 л", category: "camping", description: "Туристичний рюкзак з підвісною системою.", rates: [150, 120, 100], weekendPercent: 100, depositHryvnias: 1_000, lateFeePerHour: 15, maintenanceMinutes: 30, units: [3, 3] },
] satisfies ModelSeed[]).map((m, i) => ({ ...m, id: sid(2, i + 1) }));

export const modelId = (key: string): string => {
  const m = MODELS.find((x) => x.key === key);
  if (!m) throw new Error(`seed: немає моделі ${key}`);
  return m.id;
};

export const KITS = [
  { id: sid(3, 1), name: "Байдарка на двох", discountPercent: 10, parts: [["kayak", 1], ["paddle", 2], ["vest", 2]] as const },
  { id: sid(3, 2), name: "Похід на двох", discountPercent: 15, parts: [["tent2", 1], ["sleeping", 2], ["backpack", 2]] as const },
  { id: sid(3, 3), name: "SUP-прогулянка", discountPercent: 5, parts: [["sup", 1], ["vest", 1]] as const },
];

export const USERS = [
  { id: sid(4, 1), name: "Олена Коваль", role: "client" as const, locationId: null },
  { id: sid(4, 2), name: "Тарас Мельник", role: "client" as const, locationId: null },
  { id: sid(4, 3), name: "Марія Новак", role: "client" as const, locationId: null },
  { id: sid(4, 4), name: "Іван Петренко (Київ)", role: "staff" as const, locationId: LOCATIONS[0]!.id },
  { id: sid(4, 5), name: "Anna Wiśniewska (Warszawa)", role: "staff" as const, locationId: LOCATIONS[1]!.id },
];

export const CLIENTS = USERS.filter((u) => u.role === "client");
