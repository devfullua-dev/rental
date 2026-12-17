"use client";
// Оформлення: інтервал, контакти, підсумок з розбивкою ціни й застави, підтвердження.
// Без JavaScript — звичайні POST-форми Server Actions; з JavaScript — без перезавантаження й з миттєвою перевіркою.
import { type BookingTarget, CreateBookingRequest } from "@rental/contracts";
import { useActionState } from "react";
import { createBookingAction, joinWaitlistAction } from "../actions/booking-actions.ts";
import { ConfirmForm } from "./my-booking-actions.tsx";
import { idleState, isJoinedWaitlist } from "../lib/action-state.ts";
import { formatLocal } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { HiddenField, SelectField, TextField } from "./field.tsx";
import { withoutWaitlistKey } from "../lib/form-data.ts";
import { FormStatus } from "./form-status.tsx";
import { QuoteView } from "./quote-view.tsx";
import { useInstantValidation } from "./use-instant-validation.ts";

interface Props {
  target: BookingTarget;
  locations: { id: string; name: string }[];
  defaults: { locationId: string; start?: string | undefined; end?: string | undefined; name?: string | undefined };
  idempotencyKey: string;
  waitlistKey: string;
  modelNames: Record<string, string>;
}

export const BookingForm = ({ target, locations, defaults, idempotencyKey, waitlistKey, modelNames }: Props) => {
  const [state, action, pending] = useActionState(createBookingAction, idleState());
  const [waitState, waitAction, waitPending] = useActionState(joinWaitlistAction, idleState());
  const { clientErrors, onChange } = useInstantValidation(CreateBookingRequest, withoutWaitlistKey);
  // «Ви в черзі» — лише для того інтервалу, на який записались; для іншого кнопка черги знову доступна.
  const joined = isJoinedWaitlist(state, waitState);
  const errors = { ...state.fieldErrors, ...waitState.fieldErrors, ...clientErrors };
  const v = { ...state.values, ...waitState.values };
  const targetFields = target.kind === "model" ? { "target.kind": "model", "target.modelId": target.modelId } : { "target.kind": "kit", "target.kitId": target.kitId };

  if (state.data?.kind === "booking") {
    const b = state.data.booking;
    return (
      <section>
        <h2 className="success">{t("book.summary")}</h2>
        <p>{t("bookings.interval", { start: formatLocal(b.local.startsAt), end: formatLocal(b.local.endsAt) })}</p>
        <QuoteView quote={b.quote} />
        <h3>{t("book.items")}</h3>
        <ul>
          {b.items.map((i) => <li key={i.unitId}>{`${modelNames[i.modelId] ?? ""} ${i.inventoryNumber}`}</li>)}
        </ul>
        <p>{t("notifications.kinds.booking-created")}</p>
        <ConfirmForm bookingId={b.id} />
      </section>
    );
  }

  // Запис у чергу — окрема форма з інтервалом і контактами, на які щойно прийшла відмова.
  // Кнопка з formAction у формі броні без JavaScript не повертала стан черги: запис створювався, а сторінка про це мовчала.
  const waitValues = Object.entries(state.values).filter(([name]) => name !== "idempotencyKey" && name !== "waitlistKey" && name !== "intent");

  return (
    <>
    <form action={action} onChange={onChange} noValidate>
      <HiddenField name="idempotencyKey" value={idempotencyKey} />
      {Object.entries(targetFields).map(([name, value]) => <HiddenField key={name} name={name} value={value} />)}
      <SelectField form="book" name="locationId" label={t("quote.location")} defaultValue={v.locationId ?? defaults.locationId} error={errors.locationId}
        options={locations.map((l) => ({ value: l.id, label: l.name }))} />
      <TextField form="book" type="datetime-local" name="interval.startsAt" label={t("quote.start")} defaultValue={v["interval.startsAt"] ?? defaults.start} error={errors["interval.startsAt"]} required />
      <TextField form="book" type="datetime-local" name="interval.endsAt" label={t("quote.end")} defaultValue={v["interval.endsAt"] ?? defaults.end} error={errors["interval.endsAt"]} required />
      <fieldset>
        <legend>{t("book.contacts")}</legend>
        <TextField form="book" name="contact.name" label={t("book.name")} defaultValue={v["contact.name"] ?? defaults.name} error={errors["contact.name"]} required />
        <TextField form="book" type="tel" name="contact.phone" label={t("book.phone")} defaultValue={v["contact.phone"]} error={errors["contact.phone"]} required />
        <TextField form="book" type="email" name="contact.email" label={t("book.email")} defaultValue={v["contact.email"]} error={errors["contact.email"]} required />
      </fieldset>
      {state.data?.kind === "preview" ? (
        <section aria-labelledby="book-preview">
          <h2 id="book-preview">{t("book.preview")}</h2>
          <QuoteView quote={state.data.quote} />
        </section>
      ) : null}
      <button type="submit" name="intent" value="preview" disabled={pending}>{t("book.calculate")}</button>
      <button type="submit" name="intent" value="book" disabled={pending}>{t("book.submit")}</button>
      <FormStatus problem={state.problem} missing={state.missing} modelNames={modelNames} />
    </form>
    {state.problem === "unit-unavailable" && !joined ? (
      <form action={waitAction}>
        <HiddenField name="waitlistKey" value={waitState.values.waitlistKey ?? waitlistKey} />
        {waitValues.map(([name, value]) => <HiddenField key={name} name={name} value={value} />)}
        <button type="submit" disabled={waitPending}>{t("book.waitlist")}</button>
      </form>
    ) : null}
    <FormStatus problem={waitState.problem} />
    {joined ? <p className="success" role="status">{t("book.waitlistJoined")}</p> : null}
    </>
  );
};
