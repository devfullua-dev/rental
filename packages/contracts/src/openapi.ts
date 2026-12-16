// Генерація OpenAPI 3.1 зі схем Zod реєстру маршрутів. Ручних описів API немає.
import { z } from "zod";
import * as contracts from "./index.ts";
import { PROBLEMS, PROBLEM_CONTENT_TYPE, problemTypeUri } from "./errors.ts";
import { ROUTES, type RouteDef } from "./routes.ts";

const REF = (id: string) => `#/components/schemas/${id}`;

/** Усі експортовані схеми з іменем у PascalCase стають компонентами. */
const buildRegistry = () => {
  const registry = z.registry<{ id: string }>();
  const seen = new Set<unknown>();
  for (const [name, value] of Object.entries(contracts).sort(([a], [b]) => a.localeCompare(b))) {
    if (value instanceof z.ZodType && /^[A-Z]/.test(name) && !seen.has(value)) {
      seen.add(value);
      registry.add(value, { id: name });
    }
  }
  return registry;
};

type JsonSchema = Record<string, unknown>;

const strip = (schema: JsonSchema): JsonSchema => {
  const { $schema: _s, $id: _i, ...rest } = schema;
  return rest;
};

export const buildOpenApiDocument = (): JsonSchema => {
  const registry = buildRegistry();
  const { schemas } = z.toJSONSchema(registry, { uri: REF, io: "output", unrepresentable: "any" }) as {
    schemas: Record<string, JsonSchema>;
  };
  const inputSchemas = (z.toJSONSchema(registry, { uri: REF, io: "input", unrepresentable: "any" }) as {
    schemas: Record<string, JsonSchema>;
  }).schemas;

  const ref = (schema: z.ZodType): JsonSchema => {
    const id = registry.get(schema)?.id;
    if (!id) throw new Error("OpenAPI: схема маршруту не експортована з contracts");
    return { $ref: REF(id) };
  };

  const parameters = (route: RouteDef) => {
    const out: JsonSchema[] = [];
    for (const [where, obj] of [["path", route.params], ["query", route.query]] as const) {
      if (!obj) continue;
      for (const [name, field] of Object.entries(obj.shape)) {
        const fieldId = registry.get(field as z.ZodType)?.id;
        const schema = fieldId
          ? { $ref: REF(fieldId) }
          : strip(z.toJSONSchema(field as z.ZodType, { io: "input", unrepresentable: "any" }) as JsonSchema);
        out.push({ name, in: where, required: where === "path" || !(field as z.ZodType).safeParse(undefined).success, schema });
      }
    }
    return out;
  };

  const paths: Record<string, Record<string, JsonSchema>> = {};
  for (const [operationId, route] of Object.entries(ROUTES) as [string, RouteDef][]) {
    const responses: Record<string, JsonSchema> = {
      [route.status]: route.response
        ? { description: "OK", content: { "application/json": { schema: ref(route.response) } } }
        : { description: "No content" },
    };
    for (const slug of [...route.errors, "internal"] as const) {
      const status = String(PROBLEMS[slug].status);
      const existing = (responses[status] ??= {
        description: "Problem",
        content: { [PROBLEM_CONTENT_TYPE]: { schema: { $ref: REF("ProblemDetails") } } },
        "x-problem-types": [],
      }) as { "x-problem-types": string[] };
      if (!existing["x-problem-types"].includes(problemTypeUri(slug))) existing["x-problem-types"].push(problemTypeUri(slug));
    }
    const op: JsonSchema = {
      operationId,
      summary: route.summary,
      "x-access": route.access,
      parameters: [
        { name: "x-request-id", in: "header", required: false, schema: { type: "string" } },
        ...parameters(route),
      ],
      responses,
    };
    if (route.body) op.requestBody = { required: true, content: { "application/json": { schema: ref(route.body) } } };
    (paths[route.path] ??= {})[route.method] = op;
  }

  const components: Record<string, JsonSchema> = {};
  for (const [id, schema] of Object.entries(schemas)) {
    const input = inputSchemas[id];
    components[id] = strip(schema);
    if (input && JSON.stringify(strip(input)) !== JSON.stringify(strip(schema))) components[`${id}Input`] = strip(input);
  }

  return {
    openapi: "3.1.0",
    info: { title: "Прокат API", version: "1.0.0" },
    paths,
    components: { schemas: components },
  };
};

export const serializeOpenApi = (doc: JsonSchema): string => `${JSON.stringify(doc, null, 2)}\n`;
