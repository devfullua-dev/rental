"use client";
// Форми пункту: видача, прийом (з розрахунком застави), штраф, ремонт. Працюють без JavaScript.
import { FineKind, FineRequest } from "@rental/contracts";
import { useActionState } from "react";
import { fineAction, issueAction, receiveAction, repairAction } from "../actions/desk-actions.ts";
import { idleState } from "../lib/action-state.ts";
import { formatMoney } from "../lib/format.ts";
import { fineInput } from "../lib/money-input.ts";
import { t } from "../lib/i18n.ts";
import { HiddenField, SelectField, TextField } from "./field.tsx";
import { FormStatus } from "./form-status.tsx";
import { useInstantValidation } from "./use-instant-validation.ts";

export const IssueForm = ({ bookingId, label }: { bookingId: string; label: string }) => {
  const [state, action, pending] = useActionState(issueAction, idleState());
  if (state.data) return <p className="success" role="status">{`${label}: ${t("status.issued")}`}</p>;
  return (
    <form action={action}>
      <HiddenField name="bookingId" value={bookingId} />
      <button type="submit" disabled={pending} aria-label={`${t("desk.issue")}: ${label}`}>{t("desk.issue")}</button>
      <FormStatus problem={state.problem} />
    </form>
  );
};

export const ReceiveForm = ({ bookingId, label }: { bookingId: string; label: string }) => {
  const [state, action, pending] = useActionState(receiveAction, idleState());
  if (state.data) {
    const s = state.data.settlement;
    return (
      <p className="success" role="status">
        {`${label}: ${t("status.returned")}. ${t("desk.settlement", {
          held: formatMoney(s.heldMinor, s.currency), penalties: formatMoney(s.penaltiesMinor, s.currency),
          refund: formatMoney(s.refundMinor, s.currency), outstanding: formatMoney(s.outstandingMinor, s.currency),
        })}`}
      </p>
    );
  }
  return (
    <form action={action}>
      <HiddenField name="bookingId" value={bookingId} />
      <button type="submit" disabled={pending} aria-label={`${t("desk.receive")}: ${label}`}>{t("desk.receive")}</button>
      <FormStatus problem={state.problem} />
    </form>
  );
};

export const FineForm = ({ bookings, currency, idempotencyKey }: { bookings: { id: string; label: string }[]; currency: string; idempotencyKey: string }) => {
  const [state, action, pending] = useActionState(fineAction, idleState());
  // У браузері сума перевіряється тією ж схемою, що й на сервері (після переводу в мінорні одиниці).
  const { clientErrors, onChange } = useInstantValidation(FineRequest, fineInput);
  const errors = { ...state.fieldErrors, ...clientErrors };
  return (
    <form action={action} onChange={onChange} noValidate>
      <HiddenField name="idempotencyKey" value={state.values.idempotencyKey ?? idempotencyKey} />
      <SelectField form="fine" name="bookingId" label={t("desk.fineBooking")} defaultValue={state.values.bookingId} error={errors.bookingId}
        options={bookings.map((b) => ({ value: b.id, label: b.label }))} />
      <SelectField form="fine" name="kind" label={t("desk.fineKind")} defaultValue={state.values.kind} error={errors.kind}
        options={FineKind.options.map((k) => ({ value: k, label: t(`penaltyKinds.${k}`) }))} />
      {/* Поле в основних одиницях (гривні/злоті), тож і назва — amount; у схему йде amountMinor. */}
      <TextField form="fine" name="amount" label={t("desk.fineAmount", { currency })} defaultValue={state.values.amount} error={errors.amountMinor} required />
      <button type="submit" disabled={pending}>{t("desk.fineSubmit")}</button>
      <FormStatus problem={state.problem} />
      {state.data ? <p className="success" role="status">{t("desk.done")}</p> : null}
    </form>
  );
};

export const RepairForm = ({ units }: { units: { id: string; label: string }[] }) => {
  const [state, action, pending] = useActionState(repairAction, idleState());
  return (
    <form action={action}>
      <SelectField form="repair" name="unitId" label={t("desk.repairUnit")} defaultValue={state.values.unitId} error={state.fieldErrors.unitId}
        options={units.map((u) => ({ value: u.id, label: u.label }))} />
      <button type="submit" disabled={pending}>{t("desk.repairSubmit")}</button>
      <FormStatus problem={state.problem} />
      {state.data ? (
        <p className="success" role="status">
          {t("desk.repairDone", { reassigned: state.data.reassigned.length, atRisk: state.data.atRisk.length })}
        </p>
      ) : null}
    </form>
  );
};
