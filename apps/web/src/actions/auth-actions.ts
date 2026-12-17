"use server";
// Вхід вибором користувача з сиду; сесійний токен від API зберігається в httpOnly-cookie web.
import { LoginRequest, ROUTES, SESSION_COOKIE } from "@rental/contracts";
import { cookies } from "next/headers";
import { type ActionState, idleState, invalidState, problemState, successState } from "../lib/action-state.ts";
import { api } from "../lib/api.ts";
import { webConfig } from "../lib/config.ts";
import { fieldErrorMap, formToObject, formValues } from "../lib/form-data.ts";

const parseSessionCookie = (setCookie: string[]): { token: string; expires: Date } | null => {
  const raw = setCookie.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!raw) return null;
  const [pair, ...attrs] = raw.split(";");
  const token = decodeURIComponent(pair!.slice(SESSION_COOKIE.length + 1));
  const expiresAttr = attrs.map((a) => a.trim()).find((a) => a.toLowerCase().startsWith("expires="));
  if (!token || !expiresAttr) return null;
  return { token, expires: new Date(expiresAttr.slice("expires=".length)) };
};

export async function loginAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const values = formValues(fd);
  const parsed = LoginRequest.safeParse(formToObject(fd));
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.login, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  const session = parseSessionCookie(r.setCookie);
  if (!session) return { ...idleState(values), status: "error", problem: "internal" };
  (await cookies()).set(SESSION_COOKIE, session.token, {
    httpOnly: true, sameSite: "lax", secure: webConfig().COOKIE_SECURE, path: "/", expires: session.expires,
  });
  return successState(null);
}

export async function logoutAction(): Promise<void> {
  await api(ROUTES.logout);
  (await cookies()).delete(SESSION_COOKIE);
}
