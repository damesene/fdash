import {
  type AstItem,
  type AstType,
  loadModel,
  parseWit,
  type WitModel,
  type WitSource,
} from "@fdash-app/wit-codegen";
import { type ApiShape, type JsonSchema, shapeOf } from "./shape.ts";

type TypeRef = WitModel["interfaces"][number]["funcs"][number]["params"][number]["type"];
type TypeBody = WitModel["types"][number]["body"];

/** Every function that has a result fails with it (`result<_, plugin-error>`). */
const ERROR: TypeRef = { kind: "named", name: "plugin-error" };

/**
 * The WIT of the plugin API, the one judge of what plugins call and serve: the form for JavaScript is generated from it.
 *
 * fdash reads the types of a component from the component and converts by name (`wasm-host/src/values.rs`), so a
 * change is judged by who sends the value, as with every other schema. The functions give the direction. An interface
 * that is `@local` is linked with fixed types (`imports.rs`), so its functions and all they use stand as texts, in
 * which any change is breaking. `demands` is what every plugin must export.
 */
export function witShape(sources: readonly WitSource[]): ApiShape {
  const facts: Record<string, string> = {};
  const demands: Record<string, string> = {};
  const takes: Record<string, JsonSchema> = {};
  const gives: Record<string, JsonSchema> = {};
  // Also checks the conventions, so the syntax tree is known to be complete.
  const model = loadModel(sources);
  const items = itemsOf(sources);
  const used = new Set<string>();
  const fixed = new Set<string>();

  for (const { name, role, required, local, funcs } of model.interfaces) {
    if (role === "types") continue;
    const texts = required ? demands : facts;
    texts[`wit ${name}`] = `a plugin's ${role}`;
    for (const { name: func, params, result } of funcs) {
      const at = `wit ${name}.${func}`;
      const types = [...params.map(({ type }) => type), ...(result?.ok ? [result.ok] : [])];
      if (local) {
        texts[at] = textOf(items.get(`${name}.${func}`));
        for (const type of result === null ? types : [...types, ERROR]) collect(type, model, fixed);
        continue;
      }
      const names = params.map((param) => param.name).join(", ");
      texts[at] = `${result === null ? "" : "async "}func(${names})`;
      for (const type of types) collect(type, model, used);
      const [sent, received] = role === "import" ? [takes, gives] : [gives, takes];
      sent[`${at}, parameters`] = record(params, model);
      if (result?.ok) received[`${at}${ANSWER}`] = schemaOf(result.ok, model);
    }
  }
  collect(ERROR, model, fixed);
  const types: Record<string, JsonSchema> = {};
  for (const { name, iface, body } of model.types) {
    if (fixed.has(name)) facts[`wit ${iface}.${name}`] = textOf(items.get(`${iface}.${name}`));
    if (used.has(name) && !isInline(body)) types[typeName(name)] = bodySchema(body, model);
  }
  return shapeOf({ facts, demands, takes, gives, types });
}

/** Ends the name of the part that says what a function answers. A function without that part answers nothing. */
export const ANSWER = ", answer";

/** What a type of the WIT is called among the types of the fingerprint. */
const typeName = (name: string) => `wit ${name}`;

/** An alias stands for its target everywhere; its name is kept, as a stream is no mount although both are numbers. */
const isInline = ({ kind }: TypeBody) => kind === "alias" || kind === "json";

function bodyOf(name: string, { types }: WitModel): TypeBody {
  const found = types.find((type) => type.name === name);
  if (found === undefined) throw new Error(`The WIT has no type '${name}'`);
  return found.body;
}

/** Adds the type and every type inside it. */
function collect(type: TypeRef, model: WitModel, into: Set<string>): void {
  if (type.kind === "list") collect(type.element, model, into);
  if (type.kind === "option") collect(type.inner, model, into);
  if (type.kind !== "named" || into.has(type.name)) return;
  into.add(type.name);
  const body = bodyOf(type.name, model);
  if (body.kind === "alias") collect(body.target, model, into);
  if (body.kind === "record") for (const field of body.fields) collect(field.type, model, into);
  if (body.kind === "variant") for (const each of body.cases) if (each.type) collect(each.type, model, into);
}

/** The value in the form a message has. Numbers keep the name of their type. */
function schemaOf(type: TypeRef, model: WitModel): JsonSchema {
  switch (type.kind) {
    case "primitive":
      return { type: type.name };
    case "list":
      return { type: "array", items: schemaOf(type.element, model) };
    case "option":
      return { type: "option", items: schemaOf(type.inner, model) };
    case "named": {
      const body = bodyOf(type.name, model);
      if (body.kind === "alias") return { ...schemaOf(body.target, model), alias: type.name };
      return isInline(body) ? bodySchema(body, model) : { $ref: `#/types/${typeName(type.name)}` };
    }
  }
}

function bodySchema(body: TypeBody, model: WitModel): JsonSchema {
  switch (body.kind) {
    case "json":
      return { type: "json" };
    case "alias":
      return schemaOf(body.target, model);
    case "record":
      return record(body.fields, model);
    case "enum":
      return { type: "string", enum: body.cases.map(({ name }) => name) };
    case "variant":
      return {
        oneOf: body.cases.map(({ name, type }) => ({
          type: "object",
          properties: { tag: { const: name }, ...(type === null ? {} : { val: schemaOf(type, model) }) },
          required: type === null ? ["tag"] : ["tag", "val"],
        })),
      };
  }
}

type Fields = readonly { readonly name: string; readonly type: TypeRef }[];

/** An option that is absent is left out, so it is a field that is not required. */
const record = (fields: Fields, model: WitModel): JsonSchema => ({
  type: "object",
  properties: Object.fromEntries(
    fields.map(({ name, type }) => [name, schemaOf(type.kind === "option" ? type.inner : type, model)]),
  ),
  required: fields.filter(({ type }) => type.kind !== "option").map(({ name }) => name),
});

type Item = Exclude<AstItem, { kind: "use" }>;

/** The functions and types as they are written, by interface and name. */
function itemsOf(sources: readonly WitSource[]): ReadonlyMap<string, Item> {
  const items = new Map<string, Item>();
  for (const { name, source } of sources)
    for (const iface of parseWit(source, name).interfaces)
      for (const item of iface.items) if (item.kind !== "use") items.set(`${iface.name}.${item.name}`, item);
  return items;
}

function textOf(item: Item | undefined): string {
  switch (item?.kind) {
    case undefined:
      throw new Error("The WIT has no such function or type");
    case "alias":
      return `type ${typeText(item.target)}`;
    case "record":
      return `record { ${fieldsText(item.fields)} }`;
    case "enum":
      return `enum { ${item.cases.map(({ name }) => name).join(", ")} }`;
    case "variant": {
      const cases = item.cases.map(({ name, type }) => (type === null ? name : `${name}(${typeText(type)})`));
      return `variant { ${cases.join(", ")} }`;
    }
    case "func": {
      const result = item.result === null ? "" : ` -> ${typeText(item.result)}`;
      return `${item.async ? "async " : ""}func(${fieldsText(item.params)})${result}`;
    }
  }
}

const fieldsText = (fields: readonly { readonly name: string; readonly type: AstType }[]) =>
  fields.map(({ name, type }) => `${name}: ${typeText(type)}`).join(", ");

function typeText({ name, args }: AstType): string {
  if (args.length === 0) return name;
  return `${name}<${args.map((arg) => (arg === null ? "_" : typeText(arg))).join(", ")}>`;
}
