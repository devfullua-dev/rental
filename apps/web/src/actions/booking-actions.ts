"use server";
// Мутації клієнта. Та сама схема Zod перевіряє форму тут, у браузері та в API.
// Після зміни доступності скидаються рівно затронуті теги (updateTag — новий стан видно одразу).
import {
  type Booking, BookingActionRequest, CreateBookingRequest, JoinWaitlistRequest, OfferDecisionRequest, type Quote, QuoteRequest, ROUTES,
  type WaitlistEntry,
} from "@rental/contracts";
import { randomUUID } from "node:crypto";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import type { z } from "zod";
import { type ActionState, invalidState, problemState, successState } from "../lib/action-state.ts";
import { api } from "../lib/api.ts";
import { cachedCatalog } from "../lib/catalog-data.ts";
import { fieldErrorMap, formToObject, formValues, withoutFormOnlyFields, withoutWaitlistKey } from "../lib/form-data.ts";
import { availabilityTag, bookingTags, catalogTag } from "../lib/tags.ts";

/** Форма броні несе два ключі: idempotencyKey (бронь) і waitlistKey (запис у чергу). */
const asWaitlistRequest = ({ waitlistKey, idempotencyKey: _i, ...rest }: Record<string, unknown>) => ({ ...rest, idempotencyKey: waitlistKey });

const parse = <S extends z.ZodType>(schema: S, fd: FormData, prepare: (raw: Record<string, unknown>) => unknown = withoutWaitlistKey) => {
  const values = formValues(fd);
  const parsed = schema.safeParse(prepare(formToObject(fd)));
  return { values, parsed };
};

const invalidate = (tags: string[]) => {
  for (const tag of new Set(tags)) updateTag(tag);
};

/** Моделі цілі (для комплекту — його частини) — щоб скинути їхню доступність. */
const targetTags = async (locationId: string, target: { kind: "model"; modelId: string } | { kind: "kit"; kitId: string }) => {
  if (target.kind === "model") return [catalogTag, availabilityTag(target.modelId, locationId)];
  const kit = (await cachedCatalog(undefined, undefined)).kits.find((k) => k.id === target.kitId);
  return [catalogTag, ...(kit?.parts ?? []).map((p) => availabilityTag(p.modelId, locationId))];
};

export async function quoteAction(_prev: ActionState<Quote>, fd: FormData): Promise<ActionState<Quote>> {
  const { values, parsed } = parse(QuoteRequest, fd);
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.quote, { body: parsed.data });
  return r.ok ? successState(r.data, values) : problemState(r.problem, values);
}

/** Результат форми броні: підсумок до бронювання (нічого не зарезервовано) або створена бронь. */
export type BookingFormResult = { kind: "preview"; quote: Quote } | { kind: "booking"; booking: Booking };

/**
 * Кнопка «Розрахувати підсумок» (intent=preview) показує розбивку ціни й застави до бронювання, без резервування.
 * Регресія: підсумок з'являвся лише після створення броні, коли одиниці вже утримувались.
 */
export async function createBookingAction(_prev: ActionState<BookingFormResult>, fd: FormData): Promise<ActionState<BookingFormResult>> {
  const preview = fd.get("intent") === "preview";
  const { values, parsed } = parse(CreateBookingRequest, fd, withoutFormOnlyFields);
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  if (preview) {
    const { locationId, target, interval } = parsed.data;
    const q = await api(ROUTES.quote, { body: { locationId, target, interval } });
    return q.ok ? successState({ kind: "preview", quote: q.data }, values) : problemState(q.problem, values);
  }
  const r = await api(ROUTES.createBooking, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  invalidate(bookingTags(r.data.booking));
  return successState({ kind: "booking", booking: r.data.booking }, values);
}

export async function joinWaitlistAction(_prev: ActionState<WaitlistEntry>, fd: FormData): Promise<ActionState<WaitlistEntry>> {
  const { values, parsed } = parse(JoinWaitlistRequest, fd, asWaitlistRequest);
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.joinWaitlist, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  // Новий ключ: запис у чергу на інший інтервал з тієї ж форми — окремий запит, а не конфлікт.
  return successState(r.data.entry, { ...values, waitlistKey: randomUUID() });
}

export async function confirmBookingAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { values, parsed } = parse(BookingActionRequest, fd);
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.confirmBooking, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  redirect("/me/bookings");
}

export async function cancelBookingAction(_prev: ActionState<Booking>, fd: FormData): Promise<ActionState<Booking>> {
  const { values, parsed } = parse(BookingActionRequest, fd);
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.cancelBooking, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  invalidate(bookingTags(r.data.booking));
  return successState(r.data.booking, values);
}

export async function acceptOfferAction(_prev: ActionState<Booking>, fd: FormData): Promise<ActionState<Booking>> {
  const { values, parsed } = parse(OfferDecisionRequest, fd);
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.acceptOffer, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  invalidate(bookingTags(r.data.booking));
  return successState(r.data.booking, values);
}

export async function declineOfferAction(_prev: ActionState<WaitlistEntry>, fd: FormData): Promise<ActionState<WaitlistEntry>> {
  const { values, parsed } = parse(OfferDecisionRequest, fd);
  if (!parsed.success) return invalidState(fieldErrorMap(parsed.error), values);
  const r = await api(ROUTES.declineOffer, { body: parsed.data });
  if (!r.ok) return problemState(r.problem, values);
  invalidate(await targetTags(r.data.entry.locationId, r.data.entry.target));
  return successState(r.data.entry, values);
}
