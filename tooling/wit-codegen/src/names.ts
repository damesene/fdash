import { type InterfaceDef, JSON_TYPE } from "./wit-model.ts";

/**
 * Naming rules (ADR-0023): every WIT name becomes lowerCamelCase in JSON and TypeScript members
 * (fields, enum values, variant tags, functions, parameters), UpperCamelCase for types.
 */

export function camel(kebab: string): string {
  return kebab.replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

export function pascal(kebab: string): string {
  const name = camel(kebab);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** TypeScript name of a WIT type; `json` is `JsonValue`. */
export function typeName(wit: string): string {
  return wit === JSON_TYPE ? "JsonValue" : pascal(wit);
}

export function schemaName(wit: string): string {
  return `${typeName(wit)}Schema`;
}

/** `HostKv` for an import, `GuestCommands` for an export. */
export function interfaceTypeName(iface: InterfaceDef): string {
  return `${iface.role === "export" ? "Guest" : "Host"}${pascal(iface.name)}`;
}

/** The method name on the wire: `kv.get`, `vfs.listDir`. */
export function methodName(iface: string, func: string): string {
  return `${camel(iface)}.${camel(func)}`;
}

export function paramsSchemaName(iface: string, func: string): string {
  return `${pascal(iface)}${pascal(func)}ParamsSchema`;
}

export function resultSchemaName(iface: string, func: string): string {
  return `${pascal(iface)}${pascal(func)}ResultSchema`;
}

/** A TSDoc block for the given lines, indented; empty when there are none. */
export function docBlock(docs: readonly string[], indent = ""): string {
  if (docs.length === 0) return "";
  if (docs.length === 1) return `${indent}/** ${docs[0] ?? ""} */\n`;
  return `${indent}/**\n${docs.map((line) => `${indent} *${line === "" ? "" : ` ${line}`}`).join("\n")}\n${indent} */\n`;
}

export const GENERATED_HEADER = [
  "// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:",
  "// change the WIT and run `pnpm gen:plugin-runtime`.",
  "",
].join("\n");
