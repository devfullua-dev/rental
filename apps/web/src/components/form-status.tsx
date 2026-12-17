// Повідомлення форми за type помилки з каталогу та перелік того, чого бракує.
import type { MissingPart, ProblemSlug } from "@rental/contracts";
import { t } from "../lib/i18n.ts";

export const FormStatus = ({ problem, missing = [], modelNames = {} }: { problem: ProblemSlug | null; missing?: MissingPart[]; modelNames?: Record<string, string> }) =>
  problem ? (
    <div className="form-error" role="alert">
      <p>{t(`problems.${problem}`)}</p>
      {missing.length > 0 ? (
        <ul>
          {missing.map((m) => (
            <li key={m.modelId}>{t("book.missing", { name: modelNames[m.modelId] ?? m.modelId, required: m.required, available: m.available })}</li>
          ))}
        </ul>
      ) : null}
    </div>
  ) : null;
