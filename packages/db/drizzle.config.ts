import { defineConfig } from "drizzle-kit";

// Міграції — сирий SQL, тому лежать у src/sql/migrations (єдине місце для сирого SQL).
// DRIZZLE_OUT дозволяє скрипту звірки згенерувати міграцію в тимчасову копію.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: process.env.DRIZZLE_OUT ?? "./src/sql/migrations",
  strict: true,
  verbose: false,
});
