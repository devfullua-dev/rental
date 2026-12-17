"use client";
// Локальна інтерактивність сторінки моделі: розрахунок ціни на вибраний інтервал (Server Action, працює і без JS).
import { type BookingTarget, QuoteRequest } from "@rental/contracts";
import Link from "next/link";
import { useActionState } from "react";
import { quoteAction } from "../actions/booking-actions.ts";
import { idleState } from "../lib/action-state.ts";
import { t } from "../lib/i18n.ts";
import { HiddenField, SelectField, TextField } from "./field.tsx";
import { FormStatus } from "./form-status.tsx";
import { QuoteView } from "./quote-view.tsx";
import { useInstantValidation } from "./use-instant-validation.ts";

export const QuoteForm = ({ target, locations, defaultLocationId }: { target: BookingTarget; locations: { id: string; name: string }[]; defaultLocationId: string }) => {
  const [state, action, pending] = useActionState(quoteAction, idleState());
  const { clientErrors, onChange } = useInstantValidation(QuoteRequest);
  const errors = { ...state.fieldErrors, ...clientErrors };
  const v = state.values;
  const targetFields = target.kind === "model" ? { "target.kind": "model", "target.modelId": target.modelId } : { "target.kind": "kit", "target.kitId": target.kitId };
  const bookHref = `/book?${new URLSearchParams({
    ...(target.kind === "model" ? { modelId: target.modelId } : { kitId: target.kitId }),
    locationId: v.locationId ?? defaultLocationId,
    ...(v["interval.startsAt"] && { start: v["interval.startsAt"] }),
    ...(v["interval.endsAt"] && { end: v["interval.endsAt"] }),
  }).toString()}`;
  return (
    <form action={action} onChange={onChange} noValidate>
      {Object.entries(targetFields).map(([name, value]) => <HiddenField key={name} name={name} value={value} />)}
      <SelectField form="quote" name="locationId" label={t("quote.location")} defaultValue={v.locationId ?? defaultLocationId} error={errors.locationId}
        options={locations.map((l) => ({ value: l.id, label: l.name }))} />
      <TextField form="quote" type="datetime-local" name="interval.startsAt" label={t("quote.start")} defaultValue={v["interval.startsAt"]} error={errors["interval.startsAt"]} required />
      <TextField form="quote" type="datetime-local" name="interval.endsAt" label={t("quote.end")} defaultValue={v["interval.endsAt"]} error={errors["interval.endsAt"]} required />
      <button type="submit" disabled={pending}>{t("quote.calculate")}</button>
      <FormStatus problem={state.problem} />
      {state.data ? (
        <>
          <QuoteView quote={state.data} />
          <Link href={bookHref}>{t("model.book")}</Link>
        </>
      ) : null}
    </form>
  );
};
