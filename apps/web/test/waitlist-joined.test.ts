// Регресія: без JavaScript після «Стати в чергу» сторінка не показувала «Ви в черзі»,
// бо стан форми броні у відповіді порожній і звірка інтервалів завжди хибна.
import { describe, expect, it } from "vitest";
import { idleState, isJoinedWaitlist, problemState, successState } from "../src/lib/action-state.ts";

const interval = { locationId: "loc-1", "interval.startsAt": "2027-01-10T10:00", "interval.endsAt": "2027-01-10T18:00" };
const unavailable = problemState({ type: "/problems/unit-unavailable", title: "x", status: 409, requestId: "r" }, interval);

describe("isJoinedWaitlist", () => {
  it("без запису в чергу — ні", () => {
    expect(isJoinedWaitlist(unavailable, idleState())).toBe(false);
  });

  it("з JS: запис на той самий інтервал, що у формі броні — так", () => {
    expect(isJoinedWaitlist(unavailable, successState({}, interval))).toBe(true);
  });

  it("з JS: після зміни інтервалу у формі броні — ні (кнопка черги знову доступна)", () => {
    const changed = problemState({ type: "/problems/unit-unavailable", title: "x", status: 409, requestId: "r" }, { ...interval, "interval.endsAt": "2027-01-11T18:00" });
    expect(isJoinedWaitlist(changed, successState({}, interval))).toBe(false);
  });

  it("без JS: стан броні порожній, запис стосується щойно надісланого інтервалу — так", () => {
    expect(isJoinedWaitlist(idleState(), successState({}, interval))).toBe(true);
  });
});
