import type { AstType } from "./wit-ast.ts";
import { WitError } from "./wit-lexer.ts";
import { PRIMITIVES, type Primitive, type TypeRef } from "./wit-model.ts";

/** Where a type expression appears; some constructs are allowed only in some places. */
export interface TypeContext {
  readonly where: string;
  readonly file: string;
  /** Inside an `@local` interface, where `list<u8>` may carry bytes. */
  readonly local: boolean;
  /** Resolves a type name visible in the interface to its package-wide name, or undefined. */
  readonly lookup: (name: string) => string | undefined;
}

const UNSUPPORTED: Readonly<Record<string, string>> = {
  f32: "use f64",
  char: "use string",
  tuple: "use a record with named fields",
  future: "async types are not used; the host does the waiting",
  stream: "use a stream-id and the bytes interface",
  borrow: "resources are not used; pass ids",
  own: "resources are not used; pass ids",
  result: "result is allowed only as a function's return type",
};

function isPrimitive(name: string): name is Primitive {
  return (PRIMITIVES as readonly string[]).includes(name);
}

/** Converts a type expression, rejecting anything outside the conventions (ADR-0023). */
export function resolveType(type: AstType, context: TypeContext): TypeRef {
  const fail = (message: string): never => {
    throw new WitError(`${context.file}:${type.line}: ${context.where}: ${message}`);
  };
  const args = type.args;
  const single = (): AstType => {
    const [arg] = args;
    if (args.length !== 1 || arg === null || arg === undefined) fail(`${type.name} takes one type`);
    return arg as AstType;
  };
  const hint = UNSUPPORTED[type.name];
  if (hint !== undefined) fail(`${type.name} is outside the conventions (ADR-0023): ${hint}`);
  if (type.name === "list") {
    const element = resolveType(single(), context);
    if (element.kind === "primitive" && element.name === "u8" && !context.local) {
      fail("list<u8> (bytes) is allowed only in @local interfaces; messages carry a stream-id (ADR-0014)");
    }
    return { kind: "list", element };
  }
  if (type.name === "option") {
    const inner = resolveType(single(), context);
    if (inner.kind === "option") fail("option<option<T>> has no JSON form");
    return { kind: "option", inner };
  }
  if (args.length > 0) fail(`${type.name} takes no type arguments`);
  if (isPrimitive(type.name)) return { kind: "primitive", name: type.name };
  const local = type.name.startsWith("%") ? type.name.slice(1) : type.name;
  const name = context.lookup(local);
  if (name === undefined) fail(`unknown type ${local}`);
  return { kind: "named", name: name ?? local };
}

/** Names of the named types a type expression refers to. */
export function referencedTypes(type: TypeRef): string[] {
  switch (type.kind) {
    case "primitive":
      return [];
    case "list":
      return referencedTypes(type.element);
    case "option":
      return referencedTypes(type.inner);
    case "named":
      return [type.name];
  }
}
