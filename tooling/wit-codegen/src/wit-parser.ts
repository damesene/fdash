import type {
  AstCase,
  AstField,
  AstFile,
  AstInterface,
  AstItem,
  AstType,
  AstWorld,
  AstWorldItem,
} from "./wit-ast.ts";
import { lexWit, type Token, WitError } from "./wit-lexer.ts";

/**
 * Parser for the WIT subset of the plugin runtime interface: one package per file, interfaces with
 * `use`, `type`, `record`, `enum`, `variant` and functions, and worlds with `import`, `export` and
 * `include` of local names. Everything else is rejected with the file and line.
 */

/** WIT keywords; a name that is one must be written with `%`. */
const KEYWORDS = new Set([
  "as",
  "async",
  "bool",
  "borrow",
  "char",
  "constructor",
  "enum",
  "export",
  "f32",
  "f64",
  "flags",
  "from",
  "func",
  "future",
  "import",
  "include",
  "interface",
  "list",
  "option",
  "own",
  "package",
  "record",
  "resource",
  "result",
  "s16",
  "s32",
  "s64",
  "s8",
  "static",
  "stream",
  "string",
  "tuple",
  "type",
  "u16",
  "u32",
  "u64",
  "u8",
  "use",
  "variant",
  "with",
  "world",
]);

class Parser {
  private index = 0;
  private docs: string[] = [];
  private readonly tokens: readonly Token[];
  private readonly fileName: string;

  constructor(tokens: readonly Token[], fileName: string) {
    this.tokens = tokens;
    this.fileName = fileName;
  }

  fail(message: string, token = this.peek()): never {
    throw new WitError(`${this.fileName}:${token.line}: ${message}`);
  }

  peek(): Token {
    while (this.tokens[this.index]?.kind === "doc") {
      this.docs.push(this.tokens[this.index]?.text ?? "");
      this.index += 1;
    }
    return this.tokens[this.index] ?? this.fail("unexpected end");
  }

  next(): Token {
    const token = this.peek();
    this.index += 1;
    return token;
  }

  takeDocs(): string[] {
    this.peek();
    const docs = this.docs;
    this.docs = [];
    return docs;
  }

  expect(text: string): Token {
    const token = this.next();
    if (token.kind === "ident" ? token.escaped || token.text !== text : token.text !== text) {
      this.fail(`expected ${JSON.stringify(text)}, found ${JSON.stringify(token.text)}`, token);
    }
    return token;
  }

  accept(text: string): boolean {
    const token = this.peek();
    if (token.text !== text || token.escaped || token.kind === "doc") return false;
    this.index += 1;
    return true;
  }

  isKeyword(text: string): boolean {
    const token = this.peek();
    return token.kind === "ident" && !token.escaped && token.text === text;
  }

  name(): string {
    const token = this.next();
    if (token.kind !== "ident") this.fail(`expected a name, found ${JSON.stringify(token.text)}`, token);
    if (!token.escaped && KEYWORDS.has(token.text))
      this.fail(`keyword ${token.text} used as a name; write %${token.text}`, token);
    return token.text;
  }

  file(): AstFile {
    this.takeDocs();
    this.expect("package");
    const namespace = this.name();
    this.expect(":");
    const pkg = this.name();
    this.expect("@");
    const version = this.next();
    if (version.kind !== "version") this.fail("expected a package version", version);
    this.expect(";");
    const interfaces: AstInterface[] = [];
    const worlds: AstWorld[] = [];
    while (this.peek().kind !== "end") {
      const docs = this.takeDocs();
      const line = this.peek().line;
      if (this.accept("interface"))
        interfaces.push({ name: this.name(), docs, line, items: this.block(() => this.item()) });
      else if (this.accept("world"))
        worlds.push({ name: this.name(), docs, line, items: this.block(() => this.worldItem()) });
      else this.fail(`expected interface or world, found ${JSON.stringify(this.peek().text)}`);
    }
    return { file: this.fileName, packageId: `${namespace}:${pkg}@${version.text}`, interfaces, worlds };
  }

  block<T>(item: () => T): T[] {
    this.expect("{");
    const items: T[] = [];
    while (!this.accept("}")) items.push(item());
    return items;
  }

  list<T>(open: string, close: string, item: () => T): T[] {
    this.expect(open);
    const items: T[] = [];
    while (!this.accept(close)) {
      items.push(item());
      if (!this.accept(",")) {
        this.expect(close);
        break;
      }
    }
    return items;
  }

  type(): AstType {
    const token = this.next();
    if (token.kind !== "ident") this.fail(`expected a type, found ${JSON.stringify(token.text)}`, token);
    const args =
      this.peek().text === "<" ? this.list("<", ">", () => (this.accept("_") ? null : this.type())) : [];
    return { name: token.escaped ? `%${token.text}` : token.text, args, line: token.line };
  }

  field(): AstField {
    const docs = this.takeDocs();
    const line = this.peek().line;
    const name = this.name();
    this.expect(":");
    return { name, docs, line, type: this.type() };
  }

  item(): AstItem {
    const docs = this.takeDocs();
    const line = this.peek().line;
    if (this.accept("use")) {
      const iface = this.name();
      this.expect(".");
      const names = this.list("{", "}", () => this.name());
      this.expect(";");
      return { kind: "use", iface, names, line };
    }
    if (this.accept("type")) {
      const name = this.name();
      this.expect("=");
      const target = this.type();
      this.expect(";");
      return { kind: "alias", name, docs, line, target };
    }
    if (this.accept("record"))
      return {
        kind: "record",
        name: this.name(),
        docs,
        line,
        fields: this.list("{", "}", () => this.field()),
      };
    if (this.accept("enum")) {
      const name = this.name();
      const cases = this.list("{", "}", () => ({
        docs: this.takeDocs(),
        line: this.peek().line,
        name: this.name(),
      }));
      return { kind: "enum", name, docs, line, cases };
    }
    if (this.accept("variant"))
      return {
        kind: "variant",
        name: this.name(),
        docs,
        line,
        cases: this.list("{", "}", () => this.variantCase()),
      };
    for (const unsupported of ["flags", "resource"]) {
      if (this.isKeyword(unsupported)) this.fail(`${unsupported} is outside the conventions (ADR-0023)`);
    }
    const name = this.name();
    this.expect(":");
    if (this.isKeyword("async")) this.fail("async functions are outside the conventions (ADR-0023)");
    this.expect("func");
    const params = this.list("(", ")", () => this.field());
    const result = this.accept("->") ? this.type() : null;
    this.expect(";");
    return { kind: "func", name, docs, line, params, result };
  }

  variantCase(): AstCase {
    const docs = this.takeDocs();
    const line = this.peek().line;
    const name = this.name();
    if (!this.accept("(")) return { name, docs, line, type: null };
    const type = this.type();
    this.expect(")");
    return { name, docs, line, type };
  }

  worldItem(): AstWorldItem {
    this.takeDocs();
    const line = this.peek().line;
    const token = this.next();
    if (token.kind !== "ident" || !["import", "export", "include"].includes(token.text)) {
      this.fail(`expected import, export or include, found ${JSON.stringify(token.text)}`, token);
    }
    const target = this.name();
    if (this.peek().text !== ";") this.fail("only local interface and world names are supported in worlds");
    this.expect(";");
    return { kind: token.text as AstWorldItem["kind"], target, line };
  }
}

export function parseWit(source: string, file: string): AstFile {
  return new Parser(lexWit(source, file), file).file();
}
