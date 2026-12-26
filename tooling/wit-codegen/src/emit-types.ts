import { camel, docBlock, GENERATED_HEADER, interfaceTypeName, typeName } from "./names.ts";
import { planTypesInUse, type TypeGroups } from "./plan-types.ts";
import type { FieldDef, FuncDef, InterfaceDef, TypeDef, TypeRef, WitModel } from "./wit-model.ts";
import { referencedTypes } from "./wit-types.ts";

/**
 * TypeScript types of the plugin runtime interface, as JavaScript plugins and the JSON-RPC wire see
 * them: equal to the inferred types of the generated zod schemas (a generated test checks it).
 */

const JSON_VALUE = "string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }";

/** A type in a position where `option` means `T | null` (results, list elements, payloads). */
function tsType(type: TypeRef): string {
  switch (type.kind) {
    case "primitive":
      return type.name === "bool" ? "boolean" : type.name === "string" ? "string" : "number";
    case "list": {
      if (type.element.kind === "primitive" && type.element.name === "u8") return "Uint8Array";
      const element = tsType(type.element);
      return element.includes(" ") ? `(${element})[]` : `${element}[]`;
    }
    case "option":
      return `${tsType(type.inner)} | null`;
    case "named":
      return typeName(type.name);
  }
}

function field(def: FieldDef): string {
  const docs = docBlock(def.docs, "  ");
  if (def.type.kind === "option")
    return `${docs}  ${camel(def.name)}?: ${tsType(def.type.inner)} | undefined;\n`;
  return `${docs}  ${camel(def.name)}: ${tsType(def.type)};\n`;
}

function typeDeclaration(def: TypeDef): string {
  const name = typeName(def.name);
  const body = def.body;
  switch (body.kind) {
    case "json":
      return `${docBlock(def.docs)}export type ${name} = ${JSON_VALUE};\n`;
    case "alias":
      return `${docBlock(def.docs)}export type ${name} = ${tsType(body.target)};\n`;
    case "record":
      return `${docBlock(def.docs)}export interface ${name} {\n${body.fields.map(field).join("")}}\n`;
    case "enum": {
      const caseDocs = body.cases.flatMap((c) =>
        c.docs.length > 0 ? [`- \`${camel(c.name)}\`: ${c.docs.join(" ")}`] : [],
      );
      const docs =
        caseDocs.length > 0 && def.docs.length > 0
          ? [...def.docs, "", ...caseDocs]
          : [...def.docs, ...caseDocs];
      return `${docBlock(docs)}export type ${name} = ${body.cases.map((c) => `"${camel(c.name)}"`).join(" | ")};\n`;
    }
    case "variant": {
      const cases = body.cases.map((c) => {
        const payload = c.type === null ? "" : ` val: ${tsType(c.type)};`;
        return `${docBlock(c.docs, "  ")}  | { tag: "${camel(c.name)}";${payload} }`;
      });
      return `${docBlock(def.docs)}export type ${name} =\n${cases.join("\n")};\n`;
    }
  }
}

function params(func: FuncDef): string {
  return func.params
    .map((param, index) => {
      const name = camel(param.name);
      if (param.type.kind !== "option") return `${name}: ${tsType(param.type)}`;
      const trailing = func.params.slice(index).every((rest) => rest.type.kind === "option");
      return trailing
        ? `${name}?: ${tsType(param.type.inner)}`
        : `${name}: ${tsType(param.type.inner)} | undefined`;
    })
    .join(", ");
}

function method(func: FuncDef, host: boolean): string {
  const ok = func.result === null ? "void" : func.result.ok === null ? "void" : tsType(func.result.ok);
  const returns = func.result === null && host ? "void" : host ? `Promise<${ok}>` : `${ok} | Promise<${ok}>`;
  return `${docBlock(func.docs, "  ")}  ${camel(func.name)}(${params(func)}): ${returns};\n`;
}

function interfaceDeclaration(iface: InterfaceDef): string {
  const host = iface.role === "import";
  const kind = host ? "Host interface" : "Guest interface";
  const role = iface.local
    ? "a plugin import, local to the plugin process"
    : host
      ? "a plugin import"
      : "a plugin export";
  const lines = [`${kind} \`${iface.name}\` (${role}).`];
  if (iface.funcs.some((func) => func.result !== null)) {
    lines.push("Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).");
  }
  const docs = [...iface.docs, ...(iface.docs.length > 0 ? [""] : []), ...lines];
  return `${docBlock(docs)}export interface ${interfaceTypeName(iface)} {\n${iface.funcs.map((f) => method(f, host)).join("")}}\n`;
}

function aggregate(name: string, docs: string, interfaces: readonly InterfaceDef[]): string {
  const members = interfaces.map((iface) => {
    const optional = iface.role === "export" && !iface.required ? "?" : "";
    return `  ${camel(iface.name)}${optional}: ${interfaceTypeName(iface)};\n`;
  });
  return `/** ${docs} */\nexport interface ${name} {\n${members.join("")}}\n`;
}

/** TypeScript names of the types the functions of `interfaces` use. */
function usedTypes(interfaces: readonly InterfaceDef[]): string[] {
  const refs = interfaces.flatMap((iface) =>
    iface.funcs.flatMap((func) => [
      ...func.params.flatMap((param) => referencedTypes(param.type)),
      ...(func.result?.ok ? referencedTypes(func.result.ok) : []),
    ]),
  );
  return [...new Set(refs.map(typeName))].sort();
}

const PLAN_TYPES = "./plugin-runtime-plan-types.ts";

/** The types of a plan and of what it consists of. */
export function emitPlanTypes({ plan }: TypeGroups): string {
  return [GENERATED_HEADER, ...plan.map(typeDeclaration)].join("\n");
}

/** All other types; the module exports those of a plan too. */
export function emitTypes(groups: TypeGroups): string {
  const used = planTypesInUse(groups).map(typeName).sort();
  return [
    GENERATED_HEADER,
    ...(used.length === 0 ? [] : [`import type { ${used.join(", ")} } from "${PLAN_TYPES}";`, ""]),
    ...(groups.plan.length === 0 ? [] : [`export type * from "${PLAN_TYPES}";`, ""]),
    ...groups.others.map(typeDeclaration),
  ].join("\n");
}

/** The host and guest interfaces with their functions, and the two aggregates. */
export function emitInterfaces(model: WitModel): string {
  const withFuncs = model.interfaces.filter((iface) => iface.role !== "types");
  const imports = withFuncs.filter((iface) => iface.role === "import");
  const exports = withFuncs.filter((iface) => iface.role === "export");
  const body = [
    ...withFuncs.map(interfaceDeclaration),
    aggregate(
      "PluginHostImports",
      "Everything the host offers a plugin (imports of the world `base`).",
      imports,
    ),
    aggregate(
      "PluginGuestExports",
      "What a plugin implements (exports of the world `plugin`); only the base world's exports are required.",
      exports,
    ),
  ].join("\n");
  const types = usedTypes(withFuncs);
  return [
    GENERATED_HEADER,
    `import type { ${types.join(", ")} } from "./plugin-runtime-types.ts";`,
    "",
    body,
  ].join("\n");
}
