"use client";
import type { UserSummary } from "@rental/contracts";
import { useActionState } from "react";
import { loginAction } from "../actions/auth-actions.ts";
import { idleState } from "../lib/action-state.ts";
import { t } from "../lib/i18n.ts";
import { SelectField } from "./field.tsx";
import { FormStatus } from "./form-status.tsx";

export const LoginForm = ({ users, currentId }: { users: UserSummary[]; currentId: string | null }) => {
  const [state, action, pending] = useActionState(loginAction, idleState());
  return (
    <form action={action} className="inline-form">
      <SelectField
        form="login"
        name="userId"
        label={t("app.login.label")}
        defaultValue={state.values.userId ?? currentId ?? users[0]?.id}
        error={state.fieldErrors.userId}
        options={users.map((u) => ({ value: u.id, label: `${u.name} (${t(`app.login.${u.role}`)})` }))}
      />
      <button type="submit" disabled={pending}>
        {t("app.login.submit")}
      </button>
      <FormStatus problem={state.problem} />
    </form>
  );
};
