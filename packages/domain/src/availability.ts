// Доступність: бронюється модель, одиницю призначає система.
// Одиниця зайнята на [початок, кінець + обслуговування) і з моменту відправлення в ремонт.
// Остаточну гарантію від подвійних броней дає база (exclusion constraint); тут — підбір.
import type { MissingPart } from "@rental/contracts";
import { type LocalDay, addMinutesExact } from "./zoned-time.ts";

export interface UnitInfo {
  id: string;
  modelId: string;
  inventoryNumber: string;
  inRepairSince: Date | null;
}

/**
 * Зайнятість одиниці: [start, blockedUntil), де blockedUntil = кінець + обслуговування.
 * `ownerKey` — хто тримає одиницю: id броні, утримання чи `offer:<id>`; домену важлива лише рівність ключів.
 */
export interface Occupancy {
  unitId: string;
  ownerKey: string;
  start: Date;
  blockedUntil: Date;
}

export interface TimeWindow {
  start: Date;
  end: Date;
}

export interface PartRequest {
  modelId: string;
  quantity: number;
  maintenanceMinutes: number;
}

export interface Assignment {
  modelId: string;
  unitId: string;
}

export type Allocation = { ok: true; assignments: Assignment[] } | { ok: false; missing: MissingPart[] };

export const blockedUntil = (end: Date, maintenanceMinutes: number): Date => addMinutesExact(end, maintenanceMinutes);

export const overlaps = (a: TimeWindow, b: TimeWindow): boolean =>
  a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime();

export const isUnitFree = (unit: UnitInfo, window: TimeWindow, occupancy: readonly Occupancy[]): boolean => {
  if (unit.inRepairSince && unit.inRepairSince.getTime() < window.end.getTime()) return false;
  return !occupancy.some((o) => o.unitId === unit.id && overlaps(window, { start: o.start, end: o.blockedUntil }));
};

const byInventory = (a: UnitInfo, b: UnitInfo) => a.inventoryNumber.localeCompare(b.inventoryNumber);

export const freeUnitsOf = (
  modelId: string,
  units: readonly UnitInfo[],
  window: TimeWindow,
  occupancy: readonly Occupancy[],
): UnitInfo[] => units.filter((u) => u.modelId === modelId && isUnitFree(u, window, occupancy)).sort(byInventory);

/** Однакові моделі в запиті зливаються в одну частину. */
const mergeParts = (parts: readonly PartRequest[]): PartRequest[] => {
  const merged = new Map<string, PartRequest>();
  for (const p of parts) {
    if (!Number.isInteger(p.quantity) || p.quantity < 1) throw new RangeError("кількість має бути додатним цілим");
    const prev = merged.get(p.modelId);
    merged.set(p.modelId, prev ? { ...prev, quantity: prev.quantity + p.quantity } : { ...p });
  }
  return [...merged.values()];
};

/**
 * Атомарний підбір: або всі частини отримують одиниці, або нічого,
 * а відповідь перелічує кожну частину, якої бракує.
 */
export const allocate = (input: {
  parts: readonly PartRequest[];
  units: readonly UnitInfo[];
  occupancy: readonly Occupancy[];
  start: Date;
  end: Date;
}): Allocation => {
  if (!(input.end.getTime() > input.start.getTime())) throw new RangeError("allocate: кінець має бути після початку");
  const assignments: Assignment[] = [];
  const missing: MissingPart[] = [];
  for (const part of mergeParts(input.parts)) {
    const window = { start: input.start, end: blockedUntil(input.end, part.maintenanceMinutes) };
    const free = freeUnitsOf(part.modelId, input.units, window, input.occupancy);
    if (free.length < part.quantity) {
      missing.push({ modelId: part.modelId, required: part.quantity, available: free.length });
      continue;
    }
    for (const unit of free.slice(0, part.quantity)) assignments.push({ modelId: part.modelId, unitId: unit.id });
  }
  return missing.length > 0 ? { ok: false, missing } : { ok: true, assignments };
};

/** Скільки одиниць моделі вільні на весь інтервал (з урахуванням обслуговування). */
export const countFree = (
  modelId: string,
  units: readonly UnitInfo[],
  occupancy: readonly Occupancy[],
  window: TimeWindow,
): number => freeUnitsOf(modelId, units, window, occupancy).length;

/** Календар: для кожного дня — кількість одиниць, вільних увесь день. */
export const dayAvailability = (
  modelId: string,
  days: readonly LocalDay[],
  units: readonly UnitInfo[],
  occupancy: readonly Occupancy[],
) => {
  // Одиниця в ремонті не рахується з дня, коли її відправили (як у каталозі; регресія: календар показував «1 з 2»).
  const own = units.filter((u) => u.modelId === modelId);
  return days.map((day) => ({
    date: day.date,
    freeUnits: countFree(modelId, units, occupancy, day),
    totalUnits: own.filter((u) => !u.inRepairSince || u.inRepairSince.getTime() >= day.end.getTime()).length,
  }));
};
