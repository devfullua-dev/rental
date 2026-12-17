// Стан форми для useActionState: помилки біля полів, помилка за type з каталогу, значення полів.
import type { MissingPart, ProblemDetails, ProblemSlug } from "@rental/contracts";
import { slugFromProblemType } from "@rental/contracts";
import type { FieldErrorMap } from "./form-data.ts";

export interface ActionState<T = null> {
  status: "idle" | "error" | "success";
  fieldErrors: FieldErrorMap;
  problem: ProblemSlug | null;
  missing: MissingPart[];
  values: Record<string, string>;
  data: T | null;
}

export const idleState = <T>(values: Record<string, string> = {}): ActionState<T> => ({
  status: "idle", fieldErrors: {}, problem: null, missing: [], values, data: null,
});

export const invalidState = <T>(fieldErrors: FieldErrorMap, values: Record<string, string>): ActionState<T> => ({
  status: "error", fieldErrors, problem: "validation-failed", missing: [], values, data: null,
});

export const problemState = <T>(problem: ProblemDetails, values: Record<string, string>): ActionState<T> => ({
  status: "error",
  fieldErrors: Object.fromEntries((problem.fieldErrors ?? []).map((e) => [e.path, e.code])),
  problem: slugFromProblemType(problem.type),
  missing: problem.missing ?? [],
  values,
  data: null,
});

export const successState = <T>(data: T, values: Record<string, string> = {}): ActionState<T> => ({
  status: "success", fieldErrors: {}, problem: null, missing: [], values, data,
});
