// Місцевий час пункту з форми → моменти для потоків. Конвертація — лише через domain/zoned-time.
import type { FieldError, Interval, LocalInterval } from "@rental/contracts";
import { type Db, loadLocation } from "@rental/db";
import { LocalTimeError, fromLocalDateTime } from "@rental/domain";
import { ProblemException } from "./problem.ts";

export const toInstantInterval = async (db: Db, locationId: string, local: LocalInterval): Promise<Interval> => {
  const { timeZone } = await loadLocation(db, locationId);
  const errors: FieldError[] = [];
  const convert = (field: "startsAt" | "endsAt") => {
    try {
      return fromLocalDateTime(local[field], timeZone).toISOString();
    } catch (err) {
      if (!(err instanceof LocalTimeError)) throw err;
      // Часу немає (перехід на літній) або він неоднозначний (на зимовий) — помилка біля поля.
      errors.push({ path: `interval.${field}`, code: "invalid" });
      return "";
    }
  };
  const interval = { startsAt: convert("startsAt"), endsAt: convert("endsAt") };
  if (errors.length > 0) throw new ProblemException("validation-failed", { fieldErrors: errors });
  return interval;
};
