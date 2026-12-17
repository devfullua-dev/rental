import "server-only";
// Поточний користувач (за cookie сесії). Читається лише в динамічних частинах сторінок.
import { ROUTES, type UserSummary } from "@rental/contracts";
import { api } from "./api.ts";

export const currentUser = async (): Promise<UserSummary | null> => {
  const r = await api(ROUTES.getSession);
  return r.ok ? r.data.user : null;
};
