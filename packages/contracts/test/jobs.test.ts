import { describe, expect, it } from "vitest";
import { JOBS, JobName, jobId, parseJobData } from "../src/index.ts";

const id = "6f1c1b7e-8a4b-4c39-9a51-3b7f2a9d1e01";

describe("каталог задач", () => {
  it("кожна задача несе requestId", () => {
    for (const name of JobName.options) expect(Object.keys(JOBS[name].shape)).toContain("requestId");
  });
  it("дані перевіряються схемою", () => {
    expect(parseJobData("booking.mark-no-show", { bookingId: id, requestId: "r1" })).toEqual({ bookingId: id, requestId: "r1" });
    expect(() => parseJobData("booking.mark-no-show", { bookingId: "x", requestId: "r1" })).toThrow();
    expect(() => parseJobData("booking.mark-no-show", { bookingId: id })).toThrow();
  });
  it("jobId детермінований і без «:»", () => {
    expect(jobId("booking.expire-unconfirmed", id)).toBe(`booking.expire-unconfirmed__${id}`);
    expect(jobId("booking.expire-unconfirmed", id)).toBe(jobId("booking.expire-unconfirmed", id));
    expect(() => jobId("booking.expire-unconfirmed", "a:b")).toThrow();
  });
});
