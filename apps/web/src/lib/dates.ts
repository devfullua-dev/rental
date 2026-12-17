// Календарна арифметика над рядками дат `YYYY-MM-DD` (без часових поясів — лише номери днів).
export const addDays = (date: string, days: number): string => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
