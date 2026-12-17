// Теги кешу Next.js. Збігаються з тегами, які повертають потоки (db/flows/context.ts availabilityTags).
export const catalogTag = "catalog";
export const modelTag = (modelId: string) => `model:${modelId}`;
export const availabilityTag = (modelId: string, locationId: string) => `availability:${modelId}:${locationId}`;

/** Теги, які змінює бронь чи її відміна: каталог і доступність кожної моделі броні в пункті. */
export const bookingTags = (booking: { locationId: string; items: { modelId: string }[] }): string[] => [
  catalogTag,
  ...[...new Set(booking.items.map((i) => i.modelId))].map((m) => availabilityTag(m, booking.locationId)),
];
