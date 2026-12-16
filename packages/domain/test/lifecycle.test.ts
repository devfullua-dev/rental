import type { BookingStatus } from "@rental/contracts";
import { describe, expect, it } from "vitest";
import {
  canTransition, clientCanCancel, confirmDeadline, holdsUnits, isOfferExpired, isOverdue, offerExpiresAt,
  pickCandidate, queueOrder, shouldAutoCancel, shouldMarkNoShow,
} from "../src/index.ts";
import { d } from "./fixtures.ts";

describe("переходи статусів", () => {
  it.each([
    ["created", "confirmed", true], ["created", "issued", false], ["confirmed", "issued", true],
    ["confirmed", "no-show", true], ["issued", "returned", true], ["issued", "cancelled", false],
    ["returned", "issued", false], ["cancelled", "confirmed", false], ["no-show", "issued", false],
  ] as [BookingStatus, BookingStatus, boolean][])("%s → %s: %s", (from, to, ok) => expect(canTransition(from, to)).toBe(ok));

  it("одиниці тримають лише активні броні", () => {
    expect(["created", "confirmed", "issued", "returned", "cancelled", "no-show"].map((s) => holdsUnits(s as BookingStatus)))
      .toEqual([true, true, true, false, false, false]);
  });
  it("клієнт відміняє лише до видачі", () => {
    expect(clientCanCancel("confirmed")).toBe(true);
    expect(clientCanCancel("issued")).toBe(false);
  });
});

describe("дедлайни", () => {
  const created = d("2026-05-01T10:00:00Z");
  it("авто-відміна рівно через 2 години, лише для непідтвердженої", () => {
    expect(confirmDeadline(created)).toEqual(d("2026-05-01T12:00:00Z"));
    expect(shouldAutoCancel("created", created, d("2026-05-01T11:59:59Z"))).toBe(false);
    expect(shouldAutoCancel("created", created, d("2026-05-01T12:00:00Z"))).toBe(true);
    expect(shouldAutoCancel("confirmed", created, d("2026-05-02T12:00:00Z"))).toBe(false);
  });
  it("«не прийшов» через 3 години після початку, лише для підтвердженої", () => {
    const start = d("2026-05-02T10:00:00Z");
    expect(shouldMarkNoShow("confirmed", start, d("2026-05-02T12:59:59Z"))).toBe(false);
    expect(shouldMarkNoShow("confirmed", start, d("2026-05-02T13:00:00Z"))).toBe(true);
    expect(shouldMarkNoShow("issued", start, d("2026-05-03T13:00:00Z"))).toBe(false);
  });
  it("прострочення повернення", () => {
    const end = d("2026-05-03T10:00:00Z");
    expect(isOverdue("issued", end, end)).toBe(false);
    expect(isOverdue("issued", end, d("2026-05-03T10:00:01Z"))).toBe(true);
    expect(isOverdue("returned", end, d("2026-05-04T10:00:00Z"))).toBe(false);
  });
});

describe("лист очікування", () => {
  const e = (entryId: string, at: string, status: "waiting" | "offered" | "booked" | "cancelled" = "waiting") => ({ entryId, createdAt: d(at), status });
  it("пропозиція живе 30 хвилин", () => {
    const now = d("2026-05-01T10:00:00Z");
    expect(offerExpiresAt(now)).toEqual(d("2026-05-01T10:30:00Z"));
    expect(isOfferExpired(offerExpiresAt(now), d("2026-05-01T10:29:59Z"))).toBe(false);
    expect(isOfferExpired(offerExpiresAt(now), d("2026-05-01T10:30:00Z"))).toBe(true);
  });
  it("черга за часом запису, при рівності — за id", () => {
    expect(queueOrder([e("b", "2026-05-01T10:00:00Z"), e("c", "2026-05-01T09:00:00Z"), e("a", "2026-05-01T10:00:00Z")]).map((x) => x.entryId))
      .toEqual(["c", "a", "b"]);
  });
  it("перший підходящий: пропускає тих, хто вже має пропозицію, і тих, кого не забезпечити", () => {
    const entries = [e("1", "2026-05-01T08:00:00Z", "offered"), e("2", "2026-05-01T09:00:00Z"), e("3", "2026-05-01T10:00:00Z"), e("4", "2026-05-01T07:00:00Z", "cancelled")];
    expect(pickCandidate(entries, (x) => x.entryId !== "2")?.entryId).toBe("3");
    expect(pickCandidate(entries, () => false)).toBeNull();
  });
});
