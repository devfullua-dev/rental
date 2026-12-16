import { describe, expect, it } from "vitest";
import { PROBLEMS, ROUTES } from "../src/index.ts";
import { buildOpenApiDocument, serializeOpenApi } from "../src/openapi.ts";

describe("реєстр маршрутів", () => {
  it("метод+шлях унікальні", () => {
    const keys = Object.values(ROUTES).map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it("помилки маршрутів — лише з каталогу", () => {
    for (const r of Object.values(ROUTES)) for (const e of r.errors) expect(PROBLEMS).toHaveProperty(e);
  });
  it("параметри шляху описані схемою params", () => {
    for (const r of Object.values(ROUTES)) {
      const names = [...r.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      const declared = "params" in r ? Object.keys(r.params.shape) : [];
      expect(declared).toEqual(names);
    }
  });
});

describe("OpenAPI", () => {
  const doc = buildOpenApiDocument();
  const text = serializeOpenApi(doc);
  it("детермінований", () => {
    expect(serializeOpenApi(buildOpenApiDocument())).toBe(text);
  });
  it("усі $ref ведуть на наявні компоненти", () => {
    const schemas = (doc.components as { schemas: Record<string, unknown> }).schemas;
    for (const [, id] of text.matchAll(/"\$ref": "#\/components\/schemas\/(\w+)"/g)) expect(schemas).toHaveProperty(id!);
  });
  it("кожен маршрут присутній", () => {
    const paths = doc.paths as Record<string, Record<string, { operationId: string }>>;
    for (const [opId, r] of Object.entries(ROUTES)) expect(paths[r.path]?.[r.method]?.operationId).toBe(opId);
  });
});
