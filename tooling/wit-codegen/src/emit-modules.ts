import { GENERATED_HEADER, interfaceTypeName, schemaName, typeName } from "./names.ts";
import type { WitModel } from "./wit-model.ts";

/** The small generated modules around the types, schemas and methods. */

export function emitIndex(): string {
  return [
    GENERATED_HEADER,
    "/** The plugin runtime interface (ADR-0023), exported by `@fdash-app/contracts` as `pluginRuntime`. */",
    'export * from "./plugin-runtime-component.ts";',
    'export * from "./plugin-runtime-guest-methods.ts";',
    'export * from "./plugin-runtime-host-methods.ts";',
    'export type * from "./plugin-runtime-interfaces.ts";',
    'export * from "./plugin-runtime-methods.ts";',
    'export * from "./plugin-runtime-schemas.ts";',
    'export type * from "./plugin-runtime-types.ts";',
    "",
  ].join("\n");
}

/** Every exported type name of the generated types file. */
function exportedTypeNames(model: WitModel): string[] {
  const interfaces = model.interfaces.filter((iface) => iface.role !== "types").map(interfaceTypeName);
  return [
    ...model.types.map((def) => typeName(def.name)),
    ...interfaces,
    "PluginHostImports",
    "PluginGuestExports",
  ].sort();
}

/** A test that the inferred type of every schema equals the generated type. */
export function emitTypesTest(model: WitModel): string {
  const checks = model.types.map(
    (def) =>
      `    expectTypeOf<z.infer<typeof schemas.${schemaName(def.name)}>>().toEqualTypeOf<types.${typeName(def.name)}>();\n`,
  );
  return [
    GENERATED_HEADER,
    'import { describe, expectTypeOf, it } from "vitest";',
    'import type { z } from "zod";',
    'import type * as schemas from "./plugin-runtime-schemas.ts";',
    'import type * as types from "./plugin-runtime-types.ts";',
    "",
    'describe("generated plugin runtime types", () => {',
    '  it("equal the types the zod schemas infer", () => {',
    checks.join("").trimEnd(),
    "  });",
    "});",
    "",
  ].join("\n");
}

/** The plugin SDK's re-export of every generated type (ADR-0023, AGENTS.md "Allowed imports"). */
export function emitSdkTypes(model: WitModel): string {
  return [
    GENERATED_HEADER,
    'import type { pluginRuntime } from "@fdash-app/contracts";',
    "",
    "// The plugin runtime interface as plugins program against it; see @fdash-app/contracts `pluginRuntime`.",
    ...exportedTypeNames(model).map((name) => `export type ${name} = pluginRuntime.${name};`),
    "",
  ].join("\n");
}
