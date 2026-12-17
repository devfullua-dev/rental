// Мої броні — динамічний SSR: статуси, відміна з розрахунком утримання, пропозиції листа очікування з таймером.
import { randomUUID } from "node:crypto";
import { type Booking, ROUTES } from "@rental/contracts";
import { Suspense } from "react";
import { CancelForm, ConfirmForm, OfferForms } from "../../../components/my-booking-actions.tsx";
import { api } from "../../../lib/api.ts";
import { formatLocal, formatMoney } from "../../../lib/format.ts";
import { t } from "../../../lib/i18n.ts";
import { currentUser } from "../../../lib/session.ts";

const cancelNotice = async (b: Booking): Promise<string | null> => {
  if (b.status !== "created" && b.status !== "confirmed") return null;
  const q = await api(ROUTES.cancellationQuote, { params: { id: b.id } });
  if (!q.ok) return null;
  return q.data.free ? t("bookings.cancelFree") : t("bookings.cancelPaid", { price: formatMoney(q.data.retainedMinor, q.data.currency) });
};

const BookingCard = async ({ b }: { b: Booking }) => {
  const notice = await cancelNotice(b);
  const c = b.quote.currency;
  return (
    <li className="card">
      <h2>{b.targetName}</h2>
      <p>{`${t(`status.${b.status}`)} · ${t("bookings.interval", { start: formatLocal(b.local.startsAt), end: formatLocal(b.local.endsAt) })}`}</p>
      {b.atRisk ? <p role="alert">{t("bookings.atRisk")}</p> : null}
      <p>{t("bookings.price", { price: formatMoney(b.quote.totalMinor, c) })}</p>
      <p>{t("bookings.deposit", { price: formatMoney(b.quote.depositMinor, c) })}</p>
      {b.retainedMinor ? <p>{t("bookings.retained", { price: formatMoney(b.retainedMinor, c) })}</p> : null}
      {b.penalties.map((p) => <p key={p.id}>{t("bookings.penalty", { kind: t(`penaltyKinds.${p.kind}`), price: formatMoney(p.amountMinor, c) })}</p>)}
      {b.status === "returned" && b.deposit ? (
        <>
          <p>{t("bookings.refund", { price: formatMoney(b.deposit.refundMinor, c) })}</p>
          {b.deposit.outstandingMinor > 0 ? <p>{t("bookings.outstanding", { price: formatMoney(b.deposit.outstandingMinor, c) })}</p> : null}
        </>
      ) : null}
      {b.status === "created" ? <ConfirmForm bookingId={b.id} /> : null}
      {notice ? <CancelForm bookingId={b.id} notice={notice} /> : null}
    </li>
  );
};

const MyBookings = async () => {
  const user = await currentUser();
  if (!user || user.role !== "client") return <p role="alert">{t("app.loginRequired")}</p>;
  const r = await api(ROUTES.myBookings);
  if (!r.ok) return <p role="alert">{t(`problems.internal`)}</p>;
  const { bookings, waitlist } = r.data;
  return (
    <>
      {waitlist.length > 0 ? (
        <section>
          <h2>{t("bookings.waitlistTitle")}</h2>
          <ul className="cards">
            {waitlist.map(({ entry, offer }) => (
              <li key={entry.id} className="card">
                <h3>{entry.targetName}</h3>
                <p>{t("bookings.interval", { start: formatLocal(entry.local.startsAt), end: formatLocal(entry.local.endsAt) })}</p>
                {offer ? <OfferForms offerId={offer.id} secondsLeft={offer.secondsLeft} acceptKey={randomUUID()} declineKey={randomUUID()} /> : <p>{t("bookings.waiting")}</p>}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {bookings.length === 0 ? <p>{t("bookings.empty")}</p> : null}
      <ul className="cards">
        {bookings.map((b) => <BookingCard key={b.id} b={b} />)}
      </ul>
    </>
  );
};

export default function MyBookingsPage() {
  return (
    <>
      <h1>{t("bookings.title")}</h1>
      <Suspense fallback={<p>{t("app.loading")}</p>}>
        <MyBookings />
      </Suspense>
    </>
  );
}
