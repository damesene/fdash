import type { DeclaredNode, Field, LengthCheck, Literal, Node, NumberCheck } from "./ir.ts";
import { constantName, fieldName, rustFloat, rustInteger, rustString, typeName } from "./names.ts";
import type { NamedSchema, Registry } from "./registry.ts";

/** How a schema is written where it is used: its Rust type and a reference to its table. */
interface Use {
  readonly type: string;
  readonly table: string;
}

type ObjectNode = Extract<Node, { kind: "object" }>;

/** Types with a secret in them: no log may show it, so their `Debug` prints the name alone. */
const SECRET_TYPES: ReadonlySet<string> = new Set(["CompiledPlugin"]);

const secretDebug = (type: string) =>
  `impl std::fmt::Debug for ${type} {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("${type}(..)")
    }
}`;

/** Writes the types and schema tables of one Rust module. */
export class ModuleTypes {
  readonly #registry: Registry;
  readonly #module: string;
  readonly #blocks: string[] = [];
  readonly #patterns = new Map<string, string>();
  readonly #types = new Set<string>();
  /** The named schema being written, for the boxes of recursive types. */
  #root = "";

  constructor(registry: Registry, module: string) {
    this.#registry = registry;
    this.#module = module;
  }

  add(entry: NamedSchema): void {
    this.#root = entry.key;
    const node = this.#registry.node(entry.key);
    const table = constantName(entry.exportName);
    if (isDeclared(node)) {
      this.#declare(node, entry.type, table, entry.exportName);
      return;
    }
    const inner = this.#use(node, `${base(entry.type)}Value`);
    this.#claim(entry.type);
    this.#blocks.push(
      `/// \`${entry.exportName}\`.\npub type ${entry.type} = ${inner.type};\n\npub static ${table}: Schema = ${inner.table.replace(/^&/, "")};`,
    );
  }

  /** A second name of a schema. */
  addAlias(entry: NamedSchema, of: string): void {
    this.#root = "";
    const { type, table } = this.#reference(of);
    this.#claim(entry.type);
    this.#blocks.push(
      `/// \`${entry.exportName}\`.\npub type ${entry.type} = ${type};\n\npub static ${constantName(entry.exportName)}: &Schema = ${table};`,
    );
  }

  /** The pattern's static of this module, one for each source. */
  pattern(source: string): string {
    const known = this.#patterns.get(source);
    if (known !== undefined) return known;
    const name = `PATTERN_${this.#patterns.size + 1}`;
    this.#patterns.set(source, name);
    return name;
  }

  finish(): string {
    const patterns = [...this.#patterns].map(
      ([source, name]) => `static ${name}: Pattern = Pattern::new(${rustString(source)});`,
    );
    return [...this.#blocks, ...(patterns.length > 0 ? [patterns.join("\n")] : [])].join("\n\n");
  }

  #claim(type: string): void {
    if (this.#types.has(type)) throw new Error(`Two types named ${type} in ${this.#module}`);
    this.#types.add(type);
  }

  #use(node: Node, name: string): Use {
    if (isDeclared(node)) {
      const table = constantName(`${name}Schema`);
      this.#declare(node, name, table);
      return { type: name, table: `&${table}` };
    }
    switch (node.kind) {
      case "ref":
        return this.#reference(node.name);
      case "text":
        return { type: textType(node), table: this.#textTable(node) };
      case "number":
        return { type: numberType(node), table: `&${numberTable(node)}` };
      case "bool":
        return { type: "bool", table: "&Schema::Bool" };
      case "null":
        return { type: "()", table: "&Schema::Null" };
      case "unknown":
      case "json":
        return { type: "Json", table: `&Schema::${typeName(node.kind)}` };
      case "list": {
        const item = this.#use(node.item, `${name}Item`);
        const checks = node.checks.map(lengthTable).join(", ");
        return {
          type: `Vec<${item.type}>`,
          table: `&Schema::List { item: ${item.table}, checks: &[${checks}] }`,
        };
      }
      case "tuple": {
        const items = node.items.map((item, index) => this.#use(item, `${name}${index + 1}`));
        if (items.length !== 2) throw new Error("Only pairs have a Wire type (codec.rs)");
        return {
          type: `(${items.map((item) => item.type).join(", ")})`,
          table: `&Schema::Tuple(&[${items.map((item) => item.table).join(", ")}])`,
        };
      }
      case "record": {
        const key = this.#use(node.key, `${name}Key`);
        const value = this.#use(node.value, `${name}Value`);
        return {
          type: `Record<${value.type}>`,
          table: `&Schema::Record { key: ${key.table}, value: ${value.table} }`,
        };
      }
      case "nullable": {
        const inner = this.#use(node.inner, name);
        return { type: `Option<${inner.type}>`, table: `&Schema::Nullable(${inner.table})` };
      }
    }
  }

  #reference(key: string): Use {
    const entry = this.#registry.get(key);
    const path = entry.module === this.#module ? "" : `${entry.module}::`;
    const type = `${path}${entry.type}`;
    return {
      type: this.#registry.holds(key, this.#root) ? `Box<${type}>` : type,
      table: `&${path}${constantName(entry.exportName)}`,
    };
  }

  #textTable(node: Extract<Node, { kind: "text" }>): string {
    const checks = node.checks.map((check) => {
      if (check.bound !== "Pattern") return `TextCheck::Length(${lengthTable(check)})`;
      const message = check.message === undefined ? "None" : `Some(${rustString(check.message)})`;
      return `TextCheck::Pattern { pattern: &${this.pattern(check.source)}, message: ${message} }`;
    });
    const format = node.format === undefined ? "None" : `Some(TextFormat::${typeName(node.format)})`;
    return `&Schema::Text { format: ${format}, checks: &[${checks.join(", ")}] }`;
  }

  #declare(node: DeclaredNode, type: string, table: string, source?: string): void {
    this.#claim(type);
    // Its place comes before the types it uses, which are declared while it is written.
    const place = this.#blocks.push("") - 1;
    this.#blocks[place] = this.#declaration(node, type, table, source);
  }

  #declaration(node: DeclaredNode, type: string, table: string, source: string | undefined): string {
    const doc = source === undefined ? "" : `/// \`${source}\`.\n`;
    switch (node.kind) {
      case "values":
        return values(node.values, `${doc}${type}`, table);
      case "object":
        return `${doc}${this.#object(node, type, table)}`;
      case "union":
        return `${doc}${this.#union(node.options, type, table)}`;
      case "tagged":
        return `${doc}${this.#tagged(node.tag, node.options, type, table)}`;
    }
  }

  #object(node: ObjectNode, type: string, table: string): string {
    const members: string[] = [];
    const codec: string[] = [];
    const rows: string[] = [];
    for (const field of node.fields) {
      const single = singleValue(field.node);
      const use: Use =
        single === undefined
          ? this.#use(field.node, `${base(type)}${typeName(field.name === "*" ? "rest" : field.name)}`)
          : { type: "bool", table: `&${valuesTable([single])}` };
      rows.push(
        `    Field { name: ${rustString(field.name)}, required: ${field.presence === "required"}, schema: ${use.table} },`,
      );
      if (single !== undefined && field.presence !== "optional") continue;
      const optional = field.presence === "optional" && single === undefined;
      members.push(`    pub ${fieldName(field.name)}: ${optional ? `Option<${use.type}>` : use.type},`);
      codec.push(`    ${fieldCodec(field, single)},`);
    }
    const constants = constantFields(node);
    const others = node.refusesOthers ? "Refused" : "Dropped";
    const body = (lines: readonly string[]) => (lines.length === 0 ? "" : `\n${lines.join("\n")}\n`);
    const macro = members.length === 0 ? "wire_empty" : "wire_object";
    const fields = members.length === 0 ? "" : `, {${body(codec)}}`;
    return [
      SECRET_TYPES.has(type)
        ? `#[derive(Clone, PartialEq)]\npub struct ${type} {${body(members)}}\n\n${secretDebug(type)}`
        : `#[derive(Debug, Clone, PartialEq)]\npub struct ${type} {${body(members)}}`,
      `${macro}!(${type} = ${table}, [${constants}]${fields});`,
      `pub static ${table}: Schema = Schema::Object { others: OtherFields::${others}, fields: &[${body(rows)}] };`,
    ].join("\n\n");
  }

  #union(options: readonly Node[], type: string, table: string): string {
    const variants = options.map((option) => {
      const variant = this.#variantName(option);
      return { variant, use: this.#use(option, `${base(type)}${variant}`) };
    });
    return [
      `#[derive(Debug, Clone, PartialEq)]\npub enum ${type} {\n${variants.map(({ variant, use }) => `    ${variant}(${use.type}),`).join("\n")}\n}`,
      `wire_union!(${type} = ${table}, [${variants.map(({ variant }) => variant).join(", ")}]);`,
      `pub static ${table}: Schema = Schema::Union(&[\n${variants.map(({ use }) => `    ${use.table},`).join("\n")}\n]);`,
    ].join("\n\n");
  }

  #variantName(option: Node): string {
    if (option.kind === "ref") return this.#registry.get(option.name).type;
    if (option.kind === "object") return typeName(option.fields[0]?.name ?? "empty");
    return typeName(option.kind);
  }

  #tagged(tag: string, options: readonly Node[], type: string, table: string): string {
    const units: string[] = [];
    const holders: string[] = [];
    const members: string[] = [];
    const rows: string[] = [];
    for (const option of options) {
      const object = this.#registry.resolve(option);
      const field = object.kind === "object" ? object.fields.find(({ name }) => name === tag) : undefined;
      if (object.kind !== "object" || field?.node.kind !== "values")
        throw new Error(`An option of ${type} has no literal ${tag}`);
      const tags = field.node.values;
      const variant = tags
        .map((value) => typeName(typeof value === "string" ? value : `${tag}-${value}`))
        .join("Or");
      const literals = tags.map(literal).join(", ");
      const use = this.#use(option, `${base(type)}${variant}`);
      rows.push(`    TaggedOption { values: &[${literals}], schema: ${use.table} },`);
      const isUnit =
        option.kind === "object" && object.fields.every(({ node }) => singleValue(node) !== undefined);
      members.push(isUnit ? `    ${variant},` : `    ${variant}(${use.type}),`);
      (isUnit ? units : holders).push(isUnit ? `${variant}: ${use.type}` : `${variant}: [${literals}]`);
    }
    return [
      `#[derive(Debug, Clone, PartialEq)]\npub enum ${type} {\n${members.join("\n")}\n}`,
      `wire_tagged!(${type} = ${table}, ${rustString(tag)}, [${units.join(", ")}], [${holders.join(", ")}]);`,
      `pub static ${table}: Schema = Schema::Tagged { tag: ${rustString(tag)}, options: &[\n${rows.join("\n")}\n] };`,
    ].join("\n\n");
  }
}

const isDeclared = (node: Node): node is DeclaredNode =>
  node.kind === "values" || node.kind === "object" || node.kind === "union" || node.kind === "tagged";

/** The name that the names of its parts begin with. */
const base = (type: string): string => type.replace(/Dto$/, "");

/** The only value of a literal written in place: it is no field, because it says nothing. */
function singleValue(node: Node): Literal | undefined {
  return node.kind === "values" && node.values.length === 1 ? node.values[0] : undefined;
}

function constantFields(node: ObjectNode): string {
  return node.fields
    .filter((field) => field.presence !== "optional")
    .flatMap((field) => {
      const value = singleValue(field.node);
      return value === undefined ? [] : [`${rustString(field.name)} = ${literal(value)}`];
    })
    .join(", ");
}

function fieldCodec(field: Field, single: Literal | undefined): string {
  const names = `${fieldName(field.name)} ${rustString(field.name)}`;
  if (single !== undefined) return `flag ${names} (${literal(single)})`;
  if (field.presence === "default") return `or_default ${names} (${rustString(field.defaultText ?? "null")})`;
  return `${field.presence} ${names}`;
}

function literal(value: Literal): string {
  if (typeof value === "string") return `Literal::Text(${rustString(value)})`;
  return typeof value === "number" ? `Literal::Number(${rustFloat(value)})` : `Literal::Bool(${value})`;
}

const valuesTable = (all: readonly Literal[]): string => `Schema::Values(&[${all.map(literal).join(", ")}])`;

function values(all: readonly Literal[], type: string, table: string): string {
  const variants = all.map((value) => {
    if (typeof value !== "string") throw new Error(`${type} has a value that is not a text`);
    if (value === "") return `    Empty = "",`;
    return `    ${/^[0-9]/.test(value) ? `N${typeName(`x${value}`).slice(1)}` : typeName(value)} = ${rustString(value)},`;
  });
  return [
    `wire_values!(\n${type} = ${table} {\n${variants.join("\n")}\n});`,
    `pub static ${table}: Schema = ${valuesTable(all)};`,
  ].join("\n\n");
}

function lengthTable({ bound, limit, message }: LengthCheck): string {
  const text = message === undefined ? "None" : `Some(${rustString(message)})`;
  return `LengthCheck { bound: Bound::${bound}, limit: ${rustInteger(limit)}, message: ${text} }`;
}

function numberTable(node: { readonly whole: boolean; readonly checks: readonly NumberCheck[] }): string {
  const checks = node.checks.map(
    ({ bound, limit, inclusive }) =>
      `NumberCheck { bound: Bound::${bound}, limit: ${rustFloat(limit)}, inclusive: ${inclusive} }`,
  );
  return `Schema::Number { whole: ${node.whole}, checks: &[${checks.join(", ")}] }`;
}

function numberType(node: { readonly whole: boolean; readonly checks: readonly NumberCheck[] }): string {
  if (!node.whole) return "f64";
  return node.checks.some(({ bound, limit }) => bound === "Min" && limit >= 0) ? "u64" : "i64";
}

/**
 * `String` where the schema lets only ASCII through, `WireText` where a peer may send anything, lone
 * surrogates included.
 */
function textType(node: Extract<Node, { kind: "text" }>): string {
  if (node.format === "url") return "WebUrl";
  if (node.format === "base64") return "String";
  const ascii = node.checks.some((check) => check.bound === "Pattern" && matchesAsciiOnly(check.source));
  return ascii ? "String" : "WireText";
}

/** Whether a pattern covers the whole text and names no class that reaches beyond ASCII. */
function matchesAsciiOnly(source: string): boolean {
  const plain = source.replace(/\\\\/g, "").replace(/\\\./g, "");
  const wide =
    /\[\^|\\[SWDuxpP]|[^\u0020-\u007e]/.test(source) || /\./.test(plain.replace(/\[[^\]]*\]/g, ""));
  return (
    source.startsWith("^") &&
    source.endsWith("$") &&
    !/\|/.test(plain.replace(/\((?:[^()]|\([^()]*\))*\)/g, "")) &&
    !wide
  );
}
