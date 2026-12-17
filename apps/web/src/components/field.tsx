// Єдине місце з <input>/<select>/<textarea>: кожне поле має пов'язаний <label htmlFor> (перевіряє ESLint).
import type { FieldErrorCode } from "@rental/contracts";
import { t } from "../lib/i18n.ts";

interface BaseProps {
  /** Унікальний на сторінці префікс форми — з ним будується id поля. */
  form: string;
  name: string;
  label: string;
  error?: FieldErrorCode | undefined;
  defaultValue?: string | undefined;
  required?: boolean;
}

const ids = (form: string, name: string) => {
  const id = `${form}-${name.replaceAll(".", "-")}`;
  return { id, errorId: `${id}-error` };
};

const ErrorText = ({ id, error }: { id: string; error?: FieldErrorCode | undefined }) =>
  error ? (
    <p id={id} className="field-error" role="alert">
      {t(`fields.${error}`)}
    </p>
  ) : null;

export const TextField = ({ type = "text", ...p }: BaseProps & { type?: "text" | "email" | "tel" | "date" | "datetime-local" | "number"; min?: string; step?: string }) => {
  const { id, errorId } = ids(p.form, p.name);
  return (
    <div className="field">
      <label htmlFor={id}>{p.label}</label>
      <input
        id={id}
        name={p.name}
        type={type}
        defaultValue={p.defaultValue}
        required={p.required}
        aria-invalid={p.error ? true : undefined}
        aria-describedby={p.error ? errorId : undefined}
        {...("min" in p && p.min !== undefined ? { min: p.min } : {})}
        {...("step" in p && p.step !== undefined ? { step: p.step } : {})}
      />
      <ErrorText id={errorId} error={p.error} />
    </div>
  );
};

export const SelectField = (p: BaseProps & { options: { value: string; label: string }[] }) => {
  const { id, errorId } = ids(p.form, p.name);
  return (
    <div className="field">
      <label htmlFor={id}>{p.label}</label>
      <select id={id} name={p.name} defaultValue={p.defaultValue} required={p.required} aria-invalid={p.error ? true : undefined} aria-describedby={p.error ? errorId : undefined}>
        {p.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ErrorText id={errorId} error={p.error} />
    </div>
  );
};

/** Приховане поле (id броні, ключ ідемпотентності) — без підпису, бо його не бачить користувач. */
export const HiddenField = ({ name, value }: { name: string; value: string }) => <input type="hidden" name={name} value={value} />;
