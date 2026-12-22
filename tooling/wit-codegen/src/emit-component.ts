import { camel, GENERATED_HEADER, methodName, typeName } from "./names.ts";
import type { FuncDef, InterfaceDef, InterfaceRole, TypeDef, TypeRef, WitModel } from "./wit-model.ts";

/**
 * The tables of the WebAssembly plugin loader (ADR-0023, ADR-0037): every type and function of the
 * runtime interface as a component sees it through `jco`, so the loader converts between that form
 * and the JSON form (`bigint` for 64-bit integers, kebab-case enum values and variant tags, JSON text
 * for `json`, `undefined` for an absent option) without knowing the interface itself.
 */

const DECLARATIONS = `/**
 * A value's type inside a WebAssembly component under jco (ADR-0037): \`int\` is a JavaScript number
 * (up to 32 bits), \`bigint\` a 64-bit integer, \`bytes\` a \`Uint8Array\` (\`list<u8>\`), \`json\` JSON
 * text, \`ref\` a record, enum or variant of \`COMPONENT_TYPES\`. Aliases are resolved.
 */
export type ComponentType =
  | "bool"
  | "string"
  | "f64"
  | "int"
  | "bigint"
  | "bytes"
  | "json"
  | { readonly list: ComponentType }
  | { readonly option: ComponentType }
  | { readonly ref: string };

/** A record field, camelCase in both forms; an \`option\` field may be absent in JSON. */
export type ComponentField = readonly [name: string, type: ComponentType];

/** A variant case: its JSON tag, the kebab-case tag jco uses, its payload. */
export type ComponentCase = readonly [tag: string, wit: string, type: ComponentType | null];

export type ComponentTypeBody =
  | { readonly record: readonly ComponentField[] }
  /** JSON name to the kebab-case name jco uses. */
  | { readonly enum: Readonly<Record<string, string>> }
  | { readonly variant: readonly ComponentCase[] };

/** One function of an interface the component imports or exports. */
export interface ComponentFunction {
  /** \`<interface>.<function>\` in camelCase, the JSON-RPC method of a remote interface. */
  readonly method: string;
  /** The WIT interface (\`settings-validation\`), as in \`fdash:plugin/<interface>@<version>\`. */
  readonly interface: string;
  /** The WIT function (\`list-dir\`), as jco names it in its async import and export lists. */
  readonly wit: string;
  /** Member of the interface object in TypeScript and in jco (\`listDir\`). */
  readonly func: string;
  readonly params: readonly ComponentType[];
  /** \`null\`: one-way. Otherwise \`result<ok, plugin-error>\`, \`ok\` \`null\` for \`_\`. */
  readonly result: { readonly ok: ComponentType | null } | null;
}
`;

/** The type expression with aliases resolved, as a TypeScript literal. */
function componentType(type: TypeRef, types: ReadonlyMap<string, TypeDef>): string {
  switch (type.kind) {
    case "primitive":
      if (type.name === "bool" || type.name === "string" || type.name === "f64") return `"${type.name}"`;
      return type.name === "u64" || type.name === "s64" ? '"bigint"' : '"int"';
    case "list":
      if (type.element.kind === "primitive" && type.element.name === "u8") return '"bytes"';
      return `{ list: ${componentType(type.element, types)} }`;
    case "option":
      return `{ option: ${componentType(type.inner, types)} }`;
    case "named": {
      const def = types.get(type.name);
      if (def?.body.kind === "json") return '"json"';
      if (def?.body.kind === "alias") return componentType(def.body.target, types);
      return `{ ref: "${typeName(type.name)}" }`;
    }
  }
}

function bodyOf(def: TypeDef, types: ReadonlyMap<string, TypeDef>): string | undefined {
  const body = def.body;
  switch (body.kind) {
    case "json":
    case "alias":
      return undefined;
    case "record": {
      const fields = body.fields.map((f) => `["${camel(f.name)}", ${componentType(f.type, types)}]`);
      return `{ record: [${fields.join(", ")}] }`;
    }
    case "enum":
      return `{ enum: { ${body.cases.map((c) => `${camel(c.name)}: "${c.name}"`).join(", ")} } }`;
    case "variant": {
      const cases = body.cases.map((c) => {
        const type = c.type === null ? "null" : componentType(c.type, types);
        return `["${camel(c.name)}", "${c.name}", ${type}]`;
      });
      return `{ variant: [${cases.join(", ")}] }`;
    }
  }
}

function functionEntry(iface: InterfaceDef, func: FuncDef, types: ReadonlyMap<string, TypeDef>): string {
  const params = func.params.map((param) => componentType(param.type, types)).join(", ");
  const result =
    func.result === null
      ? "null"
      : `{ ok: ${func.result.ok === null ? "null" : componentType(func.result.ok, types)} }`;
  return [
    "  {\n",
    `    method: "${methodName(iface.name, func.name)}",\n`,
    `    interface: "${iface.name}",\n`,
    `    wit: "${func.name}",\n`,
    `    func: "${camel(func.name)}",\n`,
    `    params: [${params}],\n`,
    `    result: ${result},\n`,
    "  },\n",
  ].join("");
}

function functions(model: WitModel, role: "import" | "export", types: ReadonlyMap<string, TypeDef>): string {
  return model.interfaces
    .filter((iface) => iface.role === role)
    .flatMap((iface) => iface.funcs.map((func) => functionEntry(iface, func, types)))
    .join("");
}

/** The records, enums and variants defined in interfaces of one role, as a table body. */
function typeTable(model: WitModel, role: InterfaceRole, types: ReadonlyMap<string, TypeDef>): string {
  const roles = new Map(model.interfaces.map((iface) => [iface.name, iface.role]));
  const bodies = model.types
    .filter((def) => roles.get(def.iface) === role)
    .flatMap((def) => {
      const body = bodyOf(def, types);
      return body === undefined ? [] : [`  ${typeName(def.name)}: ${body},\n`];
    });
  return `{\n${bodies.join("")}}`;
}

const TABLE_TYPE = "Readonly<Record<string, ComponentTypeBody>>";

/**
 * The loader's tables in four files, split like the methods: the declarations with the shared
 * types (`types` interface), the host side (its types and `COMPONENT_IMPORTS`), the guest side (its
 * types and `COMPONENT_EXPORTS`), and the index joining every type into `COMPONENT_TYPES`.
 */
export function emitComponentFiles(model: WitModel): {
  readonly index: string;
  readonly types: string;
  readonly host: string;
  readonly guest: string;
} {
  const types = new Map(model.types.map((def) => [def.name, def]));
  const side = (role: "import" | "export", name: string, docs: string, fnName: string, fnDocs: string) =>
    [
      GENERATED_HEADER,
      'import type { ComponentFunction, ComponentTypeBody } from "./plugin-runtime-component-types.ts";',
      "",
      `/** ${docs} */`,
      `export const ${name}: ${TABLE_TYPE} = ${typeTable(model, role, types)};\n`,
      `/** ${fnDocs} */`,
      `export const ${fnName}: readonly ComponentFunction[] = [\n${functions(model, role, types)}];\n`,
    ].join("\n");
  return {
    types: [
      GENERATED_HEADER,
      DECLARATIONS,
      "/** Records, enums and variants of the shared `types` interface. */",
      `export const SHARED_COMPONENT_TYPES: ${TABLE_TYPE} = ${typeTable(model, "types", types)};\n`,
    ].join("\n"),
    host: side(
      "import",
      "HOST_COMPONENT_TYPES",
      "Records, enums and variants of the host interfaces.",
      "COMPONENT_IMPORTS",
      "Functions of the host interfaces, which a component imports (`@local` ones included).",
    ),
    guest: side(
      "export",
      "GUEST_COMPONENT_TYPES",
      "Records, enums and variants of the guest interfaces.",
      "COMPONENT_EXPORTS",
      "Functions of the guest interfaces, which a component exports.",
    ),
    index: [
      GENERATED_HEADER,
      'import { GUEST_COMPONENT_TYPES } from "./plugin-runtime-component-guest.ts";',
      'import { HOST_COMPONENT_TYPES } from "./plugin-runtime-component-host.ts";',
      'import { type ComponentTypeBody, SHARED_COMPONENT_TYPES } from "./plugin-runtime-component-types.ts";',
      "",
      'export { COMPONENT_EXPORTS } from "./plugin-runtime-component-guest.ts";',
      'export { COMPONENT_IMPORTS } from "./plugin-runtime-component-host.ts";',
      "export type {",
      "  ComponentCase,",
      "  ComponentField,",
      "  ComponentFunction,",
      "  ComponentType,",
      "  ComponentTypeBody,",
      '} from "./plugin-runtime-component-types.ts";',
      "",
      "/** Every record, enum and variant of the runtime interface by TypeScript name. */",
      `export const COMPONENT_TYPES: ${TABLE_TYPE} = {`,
      "  ...SHARED_COMPONENT_TYPES,",
      "  ...HOST_COMPONENT_TYPES,",
      "  ...GUEST_COMPONENT_TYPES,",
      "};",
      "",
    ].join("\n"),
  };
}
