import * as contracts from "@fdash-app/contracts";
import type { ModuleTypes } from "./emit-types.ts";
import { constantName, rustFloat, rustInteger, rustString, typeName } from "./names.ts";
import type { NamedValue, Registry } from "./registry.ts";
import { isZodSchema } from "./zod-schema.ts";

/** Exported values that no core uses, each with its reason. Anything else unknown is an error. */
const NOT_GENERATED: ReadonlyMap<string, string> = new Map([
  ["routes", "written as the route table"],
  ["renditionRoutes", "part of the route table"],
  ["userDataRoutes", "part of the route table"],
  ["USER_DATA_REGISTRY", "the same declarations as USER_DATA_DEFINITIONS, by key"],
  ["APP_SETTINGS_DEFAULTS", "part of USER_SETTINGS_DEFAULTS"],
  ["FRAME_RPC", "calls between a plugin page and the web client"],
]);

/** An exported constant as Rust, `undefined` for one that is left out on purpose. */
export function valueText(entry: NamedValue, registry: Registry, types: ModuleTypes): string | undefined {
  const { name, value } = entry;
  if (NOT_GENERATED.has(name)) return undefined;
  if (typeof value === "string") return `pub const ${name}: &str = ${rustString(value)};`;
  if (typeof value === "number") return `pub const ${name}: ${numberType(value)} = ${numberText(value)};`;
  if (value instanceof RegExp) {
    if (value.flags !== "") throw new Error(`${name} has flags`);
    return `pub static ${name}: &Pattern = &${types.pattern(value.source)};`;
  }
  if (name === "HOST_METHODS" || name === "GUEST_METHODS") return methodsText(name, entry.module, registry);
  if (name === "USER_DATA_DEFINITIONS") return definitionsText(registry);
  if (name === "MODULE_SETTINGS") return moduleSettingsText(entry.module, registry);
  if (name === "USER_SETTINGS_DEFAULTS")
    return `/// JSON text.\npub const ${name}: &str = ${rustString(JSON.stringify(value))};`;
  // What one module declares: all of them are in MODULE_SETTINGS.
  if (isModuleSettings(value)) return undefined;
  // What one module serves: all of them are in `routes`.
  if (isRoutes(value)) return undefined;
  if (isUserData(value)) return userDataText(name, entry.module, value, registry);
  if (Array.isArray(value)) return listText(name, value);
  if (typeof value === "object" && value !== null) return mapText(name, Object.entries(value));
  throw new Error(`The generator does not know the constant ${name}`);
}

const numberType = (value: number): string => (!Number.isInteger(value) ? "f64" : value < 0 ? "i64" : "u64");
const numberText = (value: number): string =>
  Number.isInteger(value) ? rustInteger(value) : rustFloat(value);

function listText(name: string, values: readonly unknown[]): string {
  if (!values.every((value) => typeof value === "string")) throw new Error(`${name} is not a list of texts`);
  return `pub const ${name}: &[&str] = &[\n${values.map((value) => `    ${rustString(value)},`).join("\n")}\n];`;
}

function mapText(name: string, entries: readonly [string, unknown][]): string {
  if (entries.every((entry): entry is [string, string] => typeof entry[1] === "string")) {
    const rows = entries.map(([key, value]) => `    (${rustString(key)}, ${rustString(value)}),`);
    return `pub const ${name}: &[(&str, &str)] = &[\n${rows.join("\n")}\n];`;
  }
  if (entries.every((entry): entry is [string, number] => Number.isInteger(entry[1]))) {
    const rows = entries.map(([key, value]) => `    (${rustString(key)}, ${numberText(value)}),`);
    return `pub const ${name}: &[(&str, i64)] = &[\n${rows.join("\n")}\n];`;
  }
  throw new Error(`The generator does not know the constant ${name}`);
}

/** A reference to the table of a named schema from `module`. */
function tableRef(schema: unknown, module: string, registry: Registry): string {
  const entry = registry.find(schema);
  const table = constantName(entry.exportName);
  return entry.module === module ? `&${table}` : `&${entry.module}::${table}`;
}

/** The type of a named schema from `module`. */
function typeRef(schema: unknown, module: string, registry: Registry): string {
  const entry = registry.find(schema);
  return entry.module === module ? entry.type : `${entry.module}::${entry.type}`;
}

const optional = (text: string | undefined): string => (text === undefined ? "None" : `Some(${text})`);
const optionalNumber = (value: number | undefined): string =>
  optional(value === undefined ? undefined : rustInteger(value));

function methodsText(name: "HOST_METHODS" | "GUEST_METHODS", module: string, registry: Registry): string {
  const rows = Object.entries(contracts.pluginRuntime[name]).map(
    ([method, { paramsSchema, resultSchema }]: [string, contracts.pluginRuntime.RuntimeMethod]) => {
      const result = isZodSchema(resultSchema) ? tableRef(resultSchema, module, registry) : undefined;
      return `    RuntimeMethod { name: ${rustString(method)}, params: ${tableRef(paramsSchema, module, registry)}, result: ${optional(result)} },`;
    },
  );
  return `pub static ${name}: &[RuntimeMethod] = &[\n${rows.join("\n")}\n];`;
}

function isUserData(value: unknown): value is contracts.UserDataDefinition {
  return typeof value === "object" && value !== null && "schemaVersion" in value && "limits" in value;
}

function userDataText(
  name: string,
  module: string,
  definition: contracts.UserDataDefinition,
  registry: Registry,
): string {
  const empty = definition.shape === "document" ? rustString(JSON.stringify(definition.empty)) : undefined;
  const { maxItems, maxValueBytes } = definition.limits;
  return [
    `pub static ${name}: UserDataDefinition = UserDataDefinition {`,
    `    key: ${rustString(definition.key)},`,
    `    shape: UserDataShape::${typeName(definition.shape)},`,
    `    schema: ${tableRef(definition.schema, module, registry)},`,
    `    normalize: normalize::<${typeRef(definition.schema, module, registry)}>,`,
    `    schema_version: ${definition.schemaVersion},`,
    `    max_items: ${optionalNumber(maxItems)},`,
    `    max_value_bytes: ${optionalNumber(maxValueBytes)},`,
    `    empty: ${optional(empty)},`,
    "};",
  ].join("\n");
}

function isRoutes(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const routes: unknown[] = Object.values(value);
  const isRoute = (one: unknown) =>
    typeof one === "object" && one !== null && "method" in one && "path" in one;
  return routes.length > 0 && routes.every(isRoute);
}

function isModuleSettings(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const settings: unknown[] = Object.values(value);
  const isSetting = (one: unknown) =>
    typeof one === "object" && one !== null && "default" in one && "schema" in one && isZodSchema(one.schema);
  return settings.length > 0 && settings.every(isSetting);
}

function moduleSettingsText(module: string, registry: Registry): string {
  const rows = Object.entries(contracts.MODULE_SETTINGS).map(
    ([key, { schema }]) => `    (${rustString(key)}, ${tableRef(schema, module, registry)}),`,
  );
  return `/// The settings of modules by their key, with what each may be.\npub static MODULE_SETTINGS: &[(&str, &Schema)] = &[\n${rows.join("\n")}\n];`;
}

function definitionsText(registry: Registry): string {
  const rows = contracts.USER_DATA_DEFINITIONS.map((definition) => {
    const entry = registry.values.find(({ value }) => value === definition);
    if (entry === undefined) throw new Error(`The declaration of ${definition.key} is not exported`);
    return `    &${entry.module}::${entry.name},`;
  });
  return `pub static USER_DATA_DEFINITIONS: &[&UserDataDefinition] = &[\n${rows.join("\n")}\n];`;
}

/** The route table with an enum of the names. */
export function routesText(registry: Registry): string {
  const routes = Object.entries(contracts.routes) as [string, contracts.RouteContract][];
  const part = (schema: unknown) =>
    optional(isZodSchema(schema) ? tableRef(schema, "routes", registry) : undefined);
  const rows = routes.map(([name, route]) => {
    const streaming =
      route.streaming === undefined ? "None" : `Some(Streaming::${typeName(route.streaming)})`;
    const revision =
      route.revision === undefined ? "None" : `Some(RevisionRule::${typeName(route.revision)})`;
    return [
      "    Route {",
      `        name: RouteName::${typeName(name)},`,
      `        method: HttpMethod::${typeName(route.method)},`,
      `        path: ${rustString(route.path)},`,
      `        params: ${part(route.params)},`,
      `        query: ${part(route.query)},`,
      `        body: ${part(route.body)},`,
      `        response: ${part(route.response)},`,
      `        streaming: ${streaming},`,
      `        mutating: ${route.mutating},`,
      `        needs_identity: ${route.identity !== "none"},`,
      `        revision: ${revision},`,
      `        body_limit_bytes: ${optionalNumber(route.bodyLimitBytes)},`,
      "    },",
    ].join("\n");
  });
  const names = routes.map(([name]) => `    ${typeName(name)} = ${rustString(name)},`);
  return [
    `text_enum!(
/// The name of a route.
RouteName {\n${names.join("\n")}\n});`,
    `/// Every route, in the order of the TypeScript table.\npub static ROUTES: &[Route] = &[\n${rows.join("\n")}\n];`,
  ].join("\n\n");
}
