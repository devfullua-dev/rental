import { describe, expect, it } from "vitest";
import { PROBLEMS, ProblemDetails, ProblemSlug, makeProblem, problemTypeUri, slugFromProblemType } from "../src/index.ts";

describe("каталог помилок", () => {
  it("статус і заголовок беруться з каталогу", () => {
    const p = makeProblem("unit-unavailable", "req-1", {
      missing: [{ modelId: "6f1c1b7e-8a4b-4c39-9a51-3b7f2a9d1e01", required: 2, available: 1 }],
    });
    expect(p).toEqual({
      type: "/problems/unit-unavailable",
      title: PROBLEMS["unit-unavailable"].title,
      status: 409,
      requestId: "req-1",
      missing: [{ modelId: "6f1c1b7e-8a4b-4c39-9a51-3b7f2a9d1e01", required: 2, available: 1 }],
    });
  });
  it("type поза каталогом не проходить схему", () => {
    expect(ProblemDetails.safeParse({ type: "/problems/whatever", title: "x", status: 400, requestId: "r" }).success).toBe(false);
  });
  it.each(ProblemSlug.options)("round-trip type ↔ slug: %s", (slug) => {
    expect(slugFromProblemType(problemTypeUri(slug))).toBe(slug);
    expect(PROBLEMS[slug].status).toBeGreaterThanOrEqual(400);
  });
  it("не додає порожніх полів", () => {
    expect(Object.keys(makeProblem("internal", "r"))).toEqual(["type", "title", "status", "requestId"]);
  });
});
