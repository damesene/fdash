import { describe, expect, it } from "vitest";
import { z } from "zod";
import { routes } from "./http/routes.ts";
import * as contracts from "./index.ts";

/**
 * C2: every contract converts to JSON Schema without loss, so another language (a worker in Rust,
 * a plugin host elsewhere) can validate the same messages. `z.toJSONSchema` throws on transforms
 * and unrepresentable types, but silently drops custom refinements and regex flags, so the schema
 * tree is also walked for those. JSON Schema files are not generated into the repository yet.
 */

type AnySchema = z.core.$ZodType;

function lossOf(schema: AnySchema, path: string, seen = new Set<AnySchema>()): string[] {
  if (seen.has(schema)) return [];
  seen.add(schema);
  const def = schema._zod.def as unknown as Record<string, unknown> & { type: string; checks?: AnySchema[] };
  const problems: string[] = [];
  for (const check of def.checks ?? []) {
    const checkDef = check._zod.def as unknown as { check: string; pattern?: RegExp };
    if (checkDef.check === "custom") problems.push(`${path}: custom refinement`);
    if (checkDef.pattern !== undefined && checkDef.pattern.flags.replace("u", "") !== "") {
      problems.push(`${path}: regex flags /${checkDef.pattern.flags}`);
    }
  }
  if (def.type === "pipe" || def.type === "transform") problems.push(`${path}: ${def.type}`);
  const children: [string, unknown][] = [];
  if (def.type === "object") {
    for (const [key, value] of Object.entries(def.shape as Record<string, unknown>))
      children.push([`${path}.${key}`, value]);
    children.push([`${path}[*]`, def.catchall]);
  }
  for (const key of ["element", "innerType", "keyType", "valueType", "in", "out", "left", "right", "rest"]) {
    children.push([`${path}.${key}`, def[key]]);
  }
  for (const key of ["options", "items"]) {
    const list = def[key];
    if (Array.isArray(list)) {
      for (const [index, item] of list.entries()) children.push([`${path}.${key}[${index}]`, item]);
    }
  }
  if (def.type === "lazy") children.push([`${path}()`, (def.getter as () => unknown)()]);
  for (const [childPath, child] of children) {
    if (child instanceof z.ZodType) problems.push(...lossOf(child, childPath, seen));
  }
  return problems;
}

function conversionErrors(name: string, schema: z.ZodType): string[] {
  const problems = lossOf(schema, name);
  for (const io of ["input", "output"] as const) {
    try {
      z.toJSONSchema(schema, { io, unrepresentable: "throw", cycles: "ref", reused: "inline" });
    } catch (error) {
      problems.push(`${name} (${io}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return problems;
}

function allSchemas(): [string, z.ZodType][] {
  const found: [string, z.ZodType][] = [];
  for (const [name, value] of Object.entries(contracts as Record<string, unknown>)) {
    if (value instanceof z.ZodType) found.push([name, value]);
  }
  // The generated plugin runtime interface (ADR-0023), exported as a namespace.
  for (const [name, value] of Object.entries(contracts.pluginRuntime as Record<string, unknown>)) {
    if (value instanceof z.ZodType) found.push([`pluginRuntime.${name}`, value]);
  }
  for (const [name, method] of Object.entries({
    ...contracts.pluginRuntime.HOST_METHODS,
    ...contracts.pluginRuntime.GUEST_METHODS,
  })) {
    found.push([`pluginRuntime.${name}.params`, method.paramsSchema]);
    if (method.resultSchema !== null) found.push([`pluginRuntime.${name}.result`, method.resultSchema]);
  }
  for (const [name, route] of Object.entries(routes)) {
    for (const part of ["params", "query", "body", "response"] as const) {
      const schema: unknown = (route as Record<string, unknown>)[part];
      if (schema instanceof z.ZodType) found.push([`routes.${name}.${part}`, schema]);
    }
  }
  return found;
}

describe("contracts as JSON Schema", () => {
  it("covers every exported schema and route part", () => {
    expect(allSchemas().length).toBeGreaterThan(60);
    expect(allSchemas().filter(([name]) => name.startsWith("pluginRuntime.")).length).toBeGreaterThan(100);
  });

  it("converts every schema without loss", () => {
    expect(allSchemas().flatMap(([name, schema]) => conversionErrors(name, schema))).toEqual([]);
  });

  it("detects what zod would drop or refuse (the check itself works)", () => {
    expect(
      conversionErrors(
        "refined",
        z.string().refine((value) => value.length > 1),
      ),
    ).toEqual(["refined: custom refinement"]);
    expect(conversionErrors("flags", z.string().regex(/a.b/s))).toEqual(["flags: regex flags /s"]);
    expect(
      conversionErrors(
        "transformed",
        z.string().transform((value) => value.length),
      ).length,
    ).toBeGreaterThan(0);
    expect(conversionErrors("nested", z.object({ a: z.array(z.string().refine(() => true)) }))).toEqual([
      "nested.a.element: custom refinement",
    ]);
    expect(conversionErrors("plain", z.object({ a: z.string().regex(/^x$/).default("x") }))).toEqual([]);
  });

  it("states the manifest's extension rule in JSON Schema, as the reader applies it", () => {
    const schema = z.toJSONSchema(contracts.PluginManifestSchema, { io: "input" }) as Record<string, unknown>;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.patternProperties).toEqual({ "^x-": {} });
  });
});
