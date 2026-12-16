import type { Tariff } from "@rental/contracts";
import type { PricedPart } from "../src/index.ts";

export const kayakTariff: Tariff = {
  currency: "UAH", day1: 80_000, days2to6: 70_000, days7plus: 60_000,
  weekendPercent: 125, deposit: 300_000, lateFeePerHour: 5_000, maintenanceMinutes: 180,
};
export const paddleTariff: Tariff = {
  currency: "UAH", day1: 10_001, days2to6: 9_001, days7plus: 8_001,
  weekendPercent: 133, deposit: 20_000, lateFeePerHour: 500, maintenanceMinutes: 30,
};
export const vestTariff: Tariff = { ...paddleTariff, day1: 5_000, days2to6: 4_000, days7plus: 3_000, weekendPercent: 100, deposit: 10_000 };

export const KAYAK = "11111111-1111-4111-8111-111111111111";
export const PADDLE = "22222222-2222-4222-8222-222222222222";
export const VEST = "33333333-3333-4333-8333-333333333333";

export const kayakPart: PricedPart = { modelId: KAYAK, modelName: "Байдарка", quantity: 1, tariff: kayakTariff };
export const kitParts: PricedPart[] = [
  kayakPart,
  { modelId: PADDLE, modelName: "Весло", quantity: 2, tariff: paddleTariff },
  { modelId: VEST, modelName: "Жилет", quantity: 2, tariff: vestTariff },
];
export const d = (s: string) => new Date(s);
