import { type AstItem, type AstType, loadModel, parseWit, type WitSource } from "@fdash-app/wit-codegen";

type Texts = Record<string, string>;

/**
 * The WIT of the plugin API, one text for each function and type, as a WebAssembly component is bound to it.
 * `demands` is what every plugin must export.
 */
export function witFacts(sources: readonly WitSource[]): { readonly facts: Texts; readonly demands: Texts } {
  const facts: Texts = {};
  const demands: Texts = {};
  // Also checks the conventions, so the syntax tree is known to be complete.
  const { interfaces } = loadModel(sources);
  const roles = new Map(interfaces.map((each) => [each.name, each]));
  for (const { name, source } of sources) {
    for (const iface of parseWit(source, name).interfaces) {
      const role = roles.get(iface.name);
      const texts = role?.required === true ? demands : facts;
      texts[`wit ${iface.name}`] = role?.role === "types" ? "types" : `a plugin's ${role?.role ?? "nothing"}`;
      for (const item of iface.items)
        if (item.kind !== "use") texts[`wit ${iface.name}.${item.name}`] = textOf(item);
    }
  }
  return { facts, demands };
}

function textOf(item: Exclude<AstItem, { kind: "use" }>): string {
  switch (item.kind) {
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
