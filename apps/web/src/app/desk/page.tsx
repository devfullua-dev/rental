// Пункт — динамічний SSR: видачі й повернення на сьогодні, штраф, ремонт, розклад одиниць по днях.
import { randomUUID } from "node:crypto";
import { type Booking, ROUTES, ScheduleQuery, type ScheduleResponse } from "@rental/contracts";
import { FineForm, IssueForm, ReceiveForm, RepairForm } from "../../components/desk-forms.tsx";
import { TextField } from "../../components/field.tsx";
import { api } from "../../lib/api.ts";
import { addDays } from "../../lib/dates.ts";
import { fieldErrorMap } from "../../lib/form-data.ts";
import { formatDate, formatLocal } from "../../lib/format.ts";
import { t } from "../../lib/i18n.ts";
import { currentUser } from "../../lib/session.ts";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const label = (b: Booking) =>
  `${b.targetName} · ${formatLocal(b.local.startsAt)} — ${formatLocal(b.local.endsAt)} · ${t("desk.client", { name: b.contact.name, phone: b.contact.phone })}`;

const Schedule = ({ schedule }: { schedule: ScheduleResponse }) => {
  const days = Array.from({ length: schedule.days }, (_, i) => addDays(schedule.from, i));
  return (
    <table>
      <caption>{t("desk.scheduleTitle")}</caption>
      <thead>
        <tr>
          <th scope="col">{t("desk.repairUnit")}</th>
          {days.map((d) => <th key={d} scope="col">{formatDate(d)}</th>)}
        </tr>
      </thead>
      <tbody>
        {schedule.units.map((u) => (
          <tr key={u.unitId}>
            <th scope="row">{`${u.inventoryNumber} · ${u.modelName}${u.inRepairSince ? ` · ${t("desk.inRepair")}` : ""}`}</th>
            {days.map((d) => {
              const slots = u.slots.filter((s) => s.localStartsAt.slice(0, 10) <= d && s.localBlockedUntil > `${d}T00:00`);
              return (
                <td key={d}>
                  {slots.length === 0 ? t("desk.free") : slots.map((s) => (
                    <div key={s.bookingId}>{t("desk.slot", { start: formatLocal(s.localStartsAt), until: formatLocal(s.localBlockedUntil), status: t(`status.${s.status}`) })}</div>
                  ))}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

const Desk = async ({ searchParams }: { searchParams: SearchParams }) => {
  const user = await currentUser();
  if (!user || user.role !== "staff") return <p role="alert">{t("app.staffRequired")}</p>;
  const today = await api(ROUTES.deskToday);
  if (!today.ok) return <p role="alert">{t("problems.internal")}</p>;
  const sp = await searchParams;
  const raw = { from: typeof sp.from === "string" && sp.from ? sp.from : today.data.date, days: typeof sp.days === "string" && sp.days ? sp.days : "7" };
  const parsed = ScheduleQuery.safeParse(raw);
  const errors = parsed.success ? {} : fieldErrorMap(parsed.error);
  const schedule = await api(ROUTES.schedule, { query: parsed.success ? parsed.data : { from: today.data.date, days: 7 } });
  const { issues, returns, fineable } = today.data;
  return (
    <>
      <h1>{t("desk.title", { date: formatDate(today.data.date) })}</h1>
      <section>
        <h2>{t("desk.issues")}</h2>
        {issues.length === 0 ? <p>{t("desk.noIssues")}</p> : null}
        <ul>
          {issues.map((b) => (
            <li key={b.id}>
              {label(b)}
              {/* Бронь «під загрозою» видати не можна (немає одиниці): замість кнопки — пояснення (регресія: кнопка давала 409). */}
              {b.atRisk ? <p role="status">{t("desk.atRisk")}</p> : <IssueForm bookingId={b.id} label={label(b)} />}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>{t("desk.returns")}</h2>
        {returns.length === 0 ? <p>{t("desk.noReturns")}</p> : null}
        <ul>
          {returns.map((b) => <li key={b.id}>{label(b)}<ReceiveForm bookingId={b.id} label={label(b)} /></li>)}
        </ul>
      </section>
      <section>
        <h2>{t("desk.fineTitle")}</h2>
        {fineable[0] ? (
          // Видані броні й повернені сьогодні; валюта — валюта пункту.
          <FineForm bookings={fineable.map((b) => ({ id: b.id, label: `${t(`status.${b.status}`)} · ${label(b)}` }))} currency={t(`currency.${fineable[0].quote.currency}`)} idempotencyKey={randomUUID()} />
        ) : (
          <p>{t("desk.noFineable")}</p>
        )}
      </section>
      {schedule.ok ? (
        <section>
          <h2>{t("desk.repairTitle")}</h2>
          <RepairForm units={schedule.data.units.filter((u) => !u.inRepairSince).map((u) => ({ id: u.unitId, label: `${u.inventoryNumber} · ${u.modelName}` }))} />
          <form method="get" action="/desk" className="inline-form">
            <TextField form="schedule" type="date" name="from" label={t("desk.scheduleFrom")} defaultValue={raw.from} error={errors.from} />
            <TextField form="schedule" type="number" name="days" label={t("desk.scheduleDays")} defaultValue={raw.days} error={errors.days} min="1" />
            <button type="submit">{t("desk.scheduleShow")}</button>
          </form>
          <Schedule schedule={schedule.data} />
        </section>
      ) : null}
    </>
  );
};

export default function DeskPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Desk searchParams={searchParams} />
  );
}
