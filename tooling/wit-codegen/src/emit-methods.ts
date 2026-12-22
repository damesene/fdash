import { zodObject, zodOf } from "./emit-schemas.ts";
import {
  camel,
  docBlock,
  GENERATED_HEADER,
  methodName,
  paramsSchemaName,
  resultSchemaName,
  schemaName,
} from "./names.ts";
import type { FuncDef, InterfaceDef, WitModel } from "./wit-model.ts";
import { referencedTypes } from "./wit-types.ts";

/**
 * The JSON-RPC methods of the plugin runtime: one per function of a remote interface, named
 * `<interface>.<function>` in camelCase, with named parameters (`params` gives their order for
 * positional calls) and the `ok` type of the result (`null` for `_`). A function without a result
 * is a notification (`resultSchema: null`). `@local` interfaces have no methods.
 */

function referencedNames(func: FuncDef): string[] {
  const types = [...func.params.map((param) => param.type), ...(func.result?.ok ? [func.result.ok] : [])];
  return types.flatMap(referencedTypes);
}

function resultSchema(func: FuncDef): string {
  if (func.result === null) return "";
  return func.result.ok === null ? "z.null()" : zodOf(func.result.ok);
}

function declarations(iface: InterfaceDef, func: FuncDef): string {
  const where = `\`${iface.name}.${func.name}\``;
  const params = `/** Named parameters of ${where}. */\nexport const ${paramsSchemaName(iface.name, func.name)} = ${zodObject(func.params)};\n`;
  if (func.result === null) return params;
  return `${params}/** Result of ${where} when it succeeds. */\nexport const ${resultSchemaName(iface.name, func.name)} = ${resultSchema(func)};\n`;
}

function entry(iface: InterfaceDef, func: FuncDef): string {
  const names = func.params.map((param) => `"${camel(param.name)}"`).join(", ");
  const result = func.result === null ? "null" : resultSchemaName(iface.name, func.name);
  return [
    docBlock(func.docs, "  "),
    `  "${methodName(iface.name, func.name)}": {\n`,
    `    interface: "${camel(iface.name)}",\n`,
    `    func: "${camel(func.name)}",\n`,
    `    params: [${names}],\n`,
    `    paramsSchema: ${paramsSchemaName(iface.name, func.name)},\n`,
    `    resultSchema: ${result},\n`,
    "  },\n",
  ].join("");
}

function table(name: string, docs: string, interfaces: readonly InterfaceDef[]): string {
  const entries = interfaces.flatMap((iface) => iface.funcs.map((func) => entry(iface, func)));
  return `/** ${docs} */\nexport const ${name} = {\n${entries.join("")}} as const satisfies Readonly<Record<string, RuntimeMethod>>;\n`;
}

/** The package constants and the shape of a method entry. */
export function emitMethodBase(model: WitModel): string {
  return [
    GENERATED_HEADER,
    'import type { z } from "zod";',
    "",
    `/** The WIT package of the plugin runtime interface. */\nexport const PLUGIN_RUNTIME_PACKAGE = "${model.packageName}";\n`,
    `/** Its version: the API version of the plugin SDK, sent in the handshake (ADR-0020). */\nexport const PLUGIN_RUNTIME_VERSION = "${model.version}";\n`,
    "/** One method of the JSON-RPC transport. */",
    "export interface RuntimeMethod {",
    "  /** The member of `PluginHostImports` or `PluginGuestExports` that implements it. */",
    "  readonly interface: string;",
    "  readonly func: string;",
    "  /** Parameter names in WIT order, for positional calls. */",
    "  readonly params: readonly string[];",
    "  readonly paramsSchema: z.ZodType;",
    "  /** `null` for a notification (no response). */",
    "  readonly resultSchema: z.ZodType | null;",
    "}",
    "",
  ].join("\n");
}

/** The methods of one side: `HOST_METHODS` (imports) or `GUEST_METHODS` (exports). */
export function emitMethods(model: WitModel, role: "import" | "export"): string {
  const remote = model.interfaces.filter((iface) => iface.role === role && !iface.local);
  const used = new Set<string>();
  for (const iface of remote) {
    for (const func of iface.funcs) for (const name of referencedNames(func)) used.add(name);
  }
  const imports = [...used].map(schemaName).sort();
  const [name, docs] =
    role === "import"
      ? ["HOST_METHODS", "Requests and notifications a plugin sends to the host, by method name."]
      : ["GUEST_METHODS", "Requests and notifications the host sends to a plugin, by method name."];
  return [
    GENERATED_HEADER,
    'import { z } from "zod";',
    'import type { RuntimeMethod } from "./plugin-runtime-methods.ts";',
    `import { ${imports.join(", ")} } from "./plugin-runtime-schemas.ts";`,
    "",
    ...remote.flatMap((iface) => iface.funcs.map((func) => declarations(iface, func))),
    table(name, docs, remote),
  ].join("\n");
}
