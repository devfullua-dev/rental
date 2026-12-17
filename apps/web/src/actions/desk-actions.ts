"use server";
// Мутації співробітника пункту. Пункт визначає API із сесії, а не форма.
import { type Booking, FineRequest, IssueRequest, type RepairResponse, RepairRequest, ROUTES, ReturnRequest, type ReturnResponse } from "@rental/contracts";
import { randomUUID } from "node:crypto";
import { refresh, updateTag } from "next/cache";
import { type ActionState, invalidState, problemState, successState } from "../lib/action-state.ts";
import { api } from "../lib/api.ts";
import { fieldErrorMap, formToObject, formValues } from "../lib/form-data.ts";
import { availabilityTag, bookingTags, catalogTag, modelTag } from "../lib/tags.ts";

export async function issueAction(_prev: ActionState<Booking>, fd: FormData): Promise<ActionState<Booking>> {
  const values = formValues(fd);
  const parsed = IssueRequest.safeParse(formToObject(fd));
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.issue, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  // Списки пункту (видачі, повернення, штрафи) перечитуються.
  refresh();
  return successState(r.data.booking, values);
}

export async function receiveAction(_prev: ActionState<ReturnResponse>, fd: FormData): Promise<ActionState<ReturnResponse>> {
  const values = formValues(fd);
  const parsed = ReturnRequest.safeParse(formToObject(fd));
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.receive, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  for (const tag of bookingTags(r.data.booking)) updateTag(tag);
  refresh();
  return successState(r.data, values);
}

export async function fineAction(_prev: ActionState<Booking>, fd: FormData): Promise<ActionState<Booking>> {
  const values = formValues(fd);
  const raw = formToObject(fd);
  // Сума вводиться в гривнях/злотих з копійками; у мінорні одиниці — цілочисельно, без плаваючої точки.
  const parsed = FineRequest.safeParse({ ...raw, amountMinor: toMinor(raw.amountMinor) });
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.fine, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  refresh();
  // Новий ключ ідемпотентності для наступного штрафу; повтор цього ж запиту (збій мережі) лишається з тим самим ключем.
  return successState(r.data.booking, { idempotencyKey: randomUUID() });
}

export async function repairAction(_prev: ActionState<RepairResponse>, fd: FormData): Promise<ActionState<RepairResponse>> {
  const values = formValues(fd);
  const parsed = RepairRequest.safeParse(formToObject(fd));
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.repair, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  updateTag(catalogTag);
  updateTag(availabilityTag(r.data.modelId, r.data.locationId));
  // Кількість справних одиниць моделі змінилась.
  updateTag(modelTag(r.data.modelId));
  refresh();
  return successState(r.data, values);
}

/** «123,45» чи «123.45» → 12345. Інший формат — undefined, і схема поверне помилку поля. */
const toMinor = (value: unknown): number | undefined => {
  if (typeof value !== "string") return undefined;
  const m = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!m) return Number.NaN;
  return Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
};
