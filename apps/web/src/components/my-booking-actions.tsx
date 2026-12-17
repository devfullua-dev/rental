"use client";
// Дії клієнта над бронню: відміна з розрахунком утримання, підтвердження; пропозиції листа очікування з таймером.
import { useActionState, useEffect, useState } from "react";
import { acceptOfferAction, cancelBookingAction, confirmBookingAction, declineOfferAction } from "../actions/booking-actions.ts";
import { idleState } from "../lib/action-state.ts";
import { t } from "../lib/i18n.ts";
import { HiddenField } from "./field.tsx";
import { FormStatus } from "./form-status.tsx";

export const CancelForm = ({ bookingId, notice }: { bookingId: string; notice: string }) => {
  const [state, action, pending] = useActionState(cancelBookingAction, idleState());
  if (state.data) return <p role="status">{t("status.cancelled")}</p>;
  return (
    <form action={action}>
      <HiddenField name="bookingId" value={bookingId} />
      <p>{notice}</p>
      <button type="submit" disabled={pending}>{t("bookings.cancel")}</button>
      <FormStatus problem={state.problem} />
    </form>
  );
};

export const ConfirmForm = ({ bookingId }: { bookingId: string }) => {
  const [state, action, pending] = useActionState(confirmBookingAction, idleState());
  return (
    <form action={action}>
      <HiddenField name="bookingId" value={bookingId} />
      <button type="submit" disabled={pending}>{t("bookings.confirm")}</button>
      <FormStatus problem={state.problem} />
    </form>
  );
};

/** Таймер від secondsLeft сервера: годинник клієнта не використовується, лише відлік інтервалу. */
const OfferTimer = ({ secondsLeft }: { secondsLeft: number }) => {
  const [left, setLeft] = useState(secondsLeft);
  useEffect(() => {
    const id = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1_000);
    return () => clearInterval(id);
  }, []);
  return (
    <p role="timer" aria-live="off">
      {left > 0 ? t("bookings.offer", { minutes: Math.floor(left / 60), seconds: left % 60 }) : t("bookings.offerExpired")}
    </p>
  );
};

/** Ключі ідемпотентності приходять із сервера: однакові при SSR і гідратації. */
export const OfferForms = ({ offerId, secondsLeft, acceptKey, declineKey }: { offerId: string; secondsLeft: number; acceptKey: string; declineKey: string }) => {
  const [accepted, accept, acceptPending] = useActionState(acceptOfferAction, idleState());
  const [declined, decline, declinePending] = useActionState(declineOfferAction, idleState());
  if (accepted.data) return <p className="success" role="status">{t("status.confirmed")}</p>;
  if (declined.data) return <p role="status">{t("status.cancelled")}</p>;
  return (
    <div>
      <OfferTimer secondsLeft={secondsLeft} />
      <form action={accept}>
        <HiddenField name="offerId" value={offerId} />
        <HiddenField name="idempotencyKey" value={acceptKey} />
        <button type="submit" disabled={acceptPending}>{t("bookings.accept")}</button>
      </form>
      <form action={decline}>
        <HiddenField name="offerId" value={offerId} />
        <HiddenField name="idempotencyKey" value={declineKey} />
        <button type="submit" disabled={declinePending}>{t("bookings.decline")}</button>
      </form>
      <FormStatus problem={accepted.problem ?? declined.problem} />
    </div>
  );
};
