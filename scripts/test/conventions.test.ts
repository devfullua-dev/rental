// Регресійні тести правил ESLint: кожне порушення соглашень ТЗ має бути впіймане, а дозволені винятки — ні.
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();
const lint = async (filePath: string, code: string) => {
  const [result] = await eslint.lintText(code, { filePath });
  return result?.messages.filter((m) => m.severity === 2) ?? [];
};

const violations: [string, string, string][] = [
  ["web ↛ db", "apps/web/src/x.ts", 'import { x } from "@rental/db"; export const y = x;'],
  ["web ↛ domain", "apps/web/src/x.ts", 'import { x } from "@rental/domain/price"; export const y = x;'],
  ["api ↛ worker", "apps/api/src/x.ts", 'import { x } from "@rental/worker"; export const y = x;'],
  ["worker ↛ api", "apps/worker/src/x.ts", 'import { x } from "@rental/api"; export const y = x;'],
  ["api ↛ worker відносним шляхом", "apps/api/src/x.ts", 'import { x } from "../../worker/src/handlers.ts"; export const y = x;'],
  ["web ↛ db відносним шляхом", "apps/web/src/lib/x.ts", 'import { x } from "../../../../packages/db/src/index.ts"; export const y = x;'],
  ["domain ↛ db", "packages/domain/src/x.ts", 'import { x } from "@rental/db"; export const y = x;'],
  ["domain ↛ node", "packages/domain/src/x.ts", 'import { readFileSync } from "node:fs"; export const y = readFileSync;'],
  ["domain ↛ redis", "packages/domain/src/x.ts", 'import { Redis } from "ioredis"; export const y = Redis;'],
  ["contracts ↛ domain", "packages/contracts/src/x.ts", 'import { x } from "@rental/domain"; export const y = x;'],
  ["заборонена axios", "apps/api/src/x.ts", 'import axios from "axios"; export const y = axios;'],
  ["заборонена lodash", "apps/web/src/x.ts", 'import { map } from "lodash"; export const y = map;'],
  ["заборонена tanstack", "apps/web/src/x.ts", 'import { useQuery } from "@tanstack/react-query"; export const y = useQuery;'],
  ["export default", "apps/api/src/x.ts", "export default 1;"],
  ["new Date()", "apps/api/src/x.ts", "export const n = new Date();"],
  ["Date.now()", "packages/domain/src/x.ts", "export const n = Date.now();"],
  ["process.env", "apps/api/src/x.ts", "export const n = process.env.X;"],
  ["сирий SQL", "apps/api/src/x.ts", "declare const sql: (s: TemplateStringsArray) => string; export const q = sql`select 1`;"],
  ["date-fns поза zoned-time", "packages/domain/src/price.ts", "import { addDays } from \"date-fns\"; export const y = addDays;"],
  ["@date-fns/tz у web", "apps/web/src/x.ts", "import { tz } from \"@date-fns/tz\"; export const y = tz;"],
  ["ioredis поза модулем Redis", "apps/api/src/x.ts", "import { Redis } from \"ioredis\"; export const y = Redis;"],
  ["ioredis в іншому файлі db", "packages/db/src/x.ts", "import { Redis } from \"ioredis\"; export const y = Redis;"],
  ["Queue у воркері", "apps/worker/src/x.ts", "import { Queue } from \"bullmq\"; export const y = Queue;"],
  ["bullmq поза модулем задач api", "apps/api/src/x.ts", "import { Queue } from \"bullmq\"; export const y = Queue;"],
  ["текст у JSX", "apps/web/src/components/x.tsx", "export const X = () => <p>Привіт</p>;"],
  ["рядок у виразі JSX", "apps/web/src/components/x.tsx", "export const X = () => <p>{\"Привіт\"}</p>;"],
  ["aria-label рядком", "apps/web/src/components/x.tsx", "export const X = () => <nav aria-label=\"Меню\" />;"],
  ["текст у JSX сторінки Next", "apps/web/src/app/page.tsx", "export default function P() { return <h1>Каталог</h1>; }"],
  ["сирий input поза field.tsx", "apps/web/src/components/x.tsx", "export const X = () => <input name=\"a\" />;"],
  ["fetch у useEffect", "apps/web/src/components/x.tsx", "declare const useEffect: (f: () => void) => void; export const X = () => { useEffect(() => { void fetch(\"/x\"); }); return null; };"],
  ["гроші як number", "packages/contracts/src/x.ts", "export interface P { price: number }"],
];

const allowed: [string, string, string][] = [
  ["відносний імпорт усередині пакета", "packages/db/test/x.test.ts", 'import { x } from "../src/index.ts"; export const y = x;'],
  ["process.env у config", "apps/api/src/config/env.ts", "export const n = process.env.X;"],
  ["годинник", "packages/domain/src/clock.ts", "export const now = () => new Date();"],
  ["default export Next", "apps/web/src/app/page.tsx", "export default function Page() { return null; }"],
  ["сирий SQL у db/src/sql", "packages/db/src/sql/q.ts", "declare const sql: (s: TemplateStringsArray) => string; export const q = sql`select 1`;"],
  ["date-fns у zoned-time", "packages/domain/src/zoned-time.ts", "import { addDays } from \"date-fns\"; export const y = addDays;"],
  ["ioredis у модулі Redis", "packages/db/src/redis.ts", "import { Redis } from \"ioredis\"; export const y = Redis;"],
  ["Worker у воркері", "apps/worker/src/x.ts", "import { Worker } from \"bullmq\"; export const y = Worker;"],
  ["Queue у модулі задач api", "apps/api/src/jobs/job-queue.service.ts", "import { Queue } from \"bullmq\"; export const y = Queue;"],
  ["input у field.tsx", "apps/web/src/components/field.tsx", "export const X = ({ id }: { id: string }) => <><label htmlFor={id} /><input id={id} /></>;"],
  ["сторінка з t()", "apps/web/src/app/page.tsx", "declare const t: (k: string) => string; export default function P() { return <h1>{t(\"catalog.title\")}</h1>; }"],
  ["api → domain", "apps/api/src/x.ts", 'import { x } from "@rental/domain"; export const y = x;'],
];

describe("ESLint-соглашения", () => {
  it.each(violations)("ловить: %s", async (_name, file, code) => {
    expect(await lint(file, code)).not.toHaveLength(0);
  });
  it.each(allowed)("дозволяє: %s", async (_name, file, code) => {
    expect(await lint(file, code)).toEqual([]);
  });
});
