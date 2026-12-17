import "server-only";
// Поточний користувач (за cookie сесії). Читається лише в динамічних частинах сторінок.
import { ROUTES, type UserSummary } from "@rental/contracts";
import { api } from "./api.ts";

export const currentUser = async (): Promise<UserSummary | null> => {
  const r = await api(ROUTES.getSession);
  if (r.ok) return r.data.user;
  // «Не увійшли» — лише 401. Інший збій не видаємо за відсутність входу.
  if (r.problem.status === 401) return null;
  throw new Error(`API session: ${r.problem.status}`);
};
