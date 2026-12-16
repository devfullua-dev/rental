// Генерує packages/contracts/openapi.json зі схем Zod.
// `--check` — падає, якщо закомічений файл відрізняється від згенерованого.
import { readFileSync, writeFileSync } from "node:fs";
import { buildOpenApiDocument, serializeOpenApi } from "../packages/contracts/src/openapi.ts";

const FILE = "packages/contracts/openapi.json";
const generated = serializeOpenApi(buildOpenApiDocument());

if (process.argv.includes("--check")) {
  let committed = "";
  try {
    committed = readFileSync(FILE, "utf8");
  } catch {
    // файлу немає — нижче це буде розбіжністю
  }
  if (committed !== generated) {
    console.error(`${FILE} застарів: запустіть \`pnpm openapi:generate\` і закомітьте результат`);
    process.exit(1);
  }
  console.log("openapi: збігається зі схемами");
} else {
  writeFileSync(FILE, generated);
  console.log(`openapi: записано ${FILE}`);
}
