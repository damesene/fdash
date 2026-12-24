import type { AstFile, AstInterface, AstItem, AstType, AstWorld } from "./wit-ast.ts";
import { WitError } from "./wit-lexer.ts";
import {
  type CaseDef,
  ERROR_TYPE,
  type FuncDef,
  type InterfaceDef,
  type InterfaceRole,
  JSON_TYPE,
  LOCAL_MARKER,
  type TypeBody,
  type TypeDef,
  type WitModel,
} from "./wit-model.ts";
import { referencedTypes, resolveType, type TypeContext } from "./wit-types.ts";

/** Which worlds give the roles: `base` holds the required exports, `plugin` everything. */
export interface WorldNames {
  readonly base: string;
  readonly full: string;
}

interface Located {
  readonly iface: AstInterface;
  readonly file: string;
}

function fail(file: string, line: number, message: string): never {
  throw new WitError(`${file}:${line}: ${message}`);
}

function collect(files: readonly AstFile[]): {
  interfaces: Map<string, Located>;
  worlds: Map<string, AstWorld>;
} {
  const interfaces = new Map<string, Located>();
  const worlds = new Map<string, AstWorld>();
  const packageId = files[0]?.packageId;
  for (const file of files) {
    if (file.packageId !== packageId)
      fail(file.file, 1, `package ${file.packageId} differs from ${packageId ?? ""}`);
    for (const iface of file.interfaces) {
      if (interfaces.has(iface.name)) fail(file.file, iface.line, `interface ${iface.name} is defined twice`);
      interfaces.set(iface.name, { iface, file: file.file });
    }
    for (const world of file.worlds) {
      if (worlds.has(world.name)) fail(file.file, world.line, `world ${world.name} is defined twice`);
      worlds.set(world.name, world);
    }
  }
  return { interfaces, worlds };
}

/** Imports and exports of a world, following `include`. */
function worldRoles(
  name: string,
  worlds: Map<string, AstWorld>,
  seen: string[] = [],
): Map<string, "import" | "export"> {
  const world = worlds.get(name);
  if (world === undefined || seen.includes(name))
    throw new WitError(`world ${name} is missing or includes itself`);
  const roles = new Map<string, "import" | "export">();
  for (const item of world.items) {
    const entries =
      item.kind === "include"
        ? worldRoles(item.target, worlds, [...seen, name])
        : new Map([[item.target, item.kind]]);
    for (const [iface, role] of entries) {
      if (roles.get(iface) !== undefined && roles.get(iface) !== role) {
        throw new WitError(`world ${name}: ${iface} is both imported and exported`);
      }
      roles.set(iface, role);
    }
  }
  return roles;
}

function definedTypes(items: readonly AstItem[]): string[] {
  return items.flatMap((item) => (item.kind === "use" || item.kind === "func" ? [] : [item.name]));
}

function typeBody(item: AstItem, context: TypeContext, file: string): TypeBody {
  const docsOf = (docs: readonly string[]) => docs;
  switch (item.kind) {
    case "record":
      if (item.fields.length === 0) fail(file, item.line, `record ${item.name} has no fields`);
      return {
        kind: "record",
        fields: item.fields.map((field) => ({
          name: field.name,
          docs: docsOf(field.docs),
          type: resolveType(field.type, { ...context, where: `${item.name}.${field.name}` }),
        })),
      };
    case "enum":
      return { kind: "enum", cases: item.cases.map((c) => ({ name: c.name, docs: c.docs, type: null })) };
    case "variant":
      return {
        kind: "variant",
        cases: item.cases.map(
          (c): CaseDef => ({
            name: c.name,
            docs: c.docs,
            type:
              c.type === null ? null : resolveType(c.type, { ...context, where: `${item.name}.${c.name}` }),
          }),
        ),
      };
    case "alias":
      if (item.name === JSON_TYPE) {
        if (item.target.name !== "string" || item.target.args.length > 0)
          fail(file, item.line, "json must alias string");
        return { kind: "json" };
      }
      return { kind: "alias", target: resolveType(item.target, { ...context, where: item.name }) };
    case "use":
    case "func":
      return fail(file, item.line, "not a type");
  }
}

function funcResult(result: AstType | null, context: TypeContext): FuncDef["result"] {
  if (result === null) return null;
  const [ok, err] = result.args;
  if (result.name !== "result" || result.args.length !== 2 || err === null || err === undefined) {
    fail(
      context.file,
      result.line,
      `${context.where}: return result<T, ${ERROR_TYPE}> or result<_, ${ERROR_TYPE}>, or nothing for a one-way call`,
    );
  }
  if (err?.name !== ERROR_TYPE || err.args.length > 0 || context.lookup(ERROR_TYPE) === undefined) {
    fail(context.file, result.line, `${context.where}: the error type must be ${ERROR_TYPE}`);
  }
  return { ok: ok === null || ok === undefined ? null : resolveType(ok, context) };
}

/** A function is `async` exactly where its caller or its body may wait (ADR-0023). */
function checkAsync(
  func: AstItem & { readonly kind: "func" },
  role: InterfaceRole | undefined,
  reject: (message: string) => never,
): void {
  if (role === "export" && !func.async) reject("a plugin's functions are async func");
  if (role === "import" && func.async !== (func.result !== null))
    reject(
      func.async
        ? "without a result nobody waits; write func"
        : "a host function with a result is async func",
    );
}

function sortTypes(types: Map<string, TypeDef>): TypeDef[] {
  const sorted: TypeDef[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (name: string, path: string[]) => {
    if (state.get(name) === "done") return;
    if (state.get(name) === "visiting")
      throw new WitError(`recursive types: ${[...path, name].join(" -> ")}`);
    state.set(name, "visiting");
    const type = types.get(name);
    if (type === undefined) throw new WitError(`unknown type ${name}`);
    const body = type.body;
    const refs =
      body.kind === "record"
        ? body.fields.flatMap((field) => referencedTypes(field.type))
        : body.kind === "variant"
          ? body.cases.flatMap((c) => (c.type === null ? [] : referencedTypes(c.type)))
          : body.kind === "alias"
            ? referencedTypes(body.target)
            : [];
    for (const ref of refs) visit(ref, [...path, name]);
    state.set(name, "done");
    sorted.push(type);
  };
  for (const name of types.keys()) visit(name, []);
  return sorted;
}

/** Resolves the files of one WIT package and checks every convention of ADR-0023. */
export function resolveWit(files: readonly AstFile[], worldNames: WorldNames): WitModel {
  const { interfaces, worlds } = collect(files);
  const full = worldRoles(worldNames.full, worlds);
  const base = worldRoles(worldNames.base, worlds);
  const owner = new Map<string, string>();
  for (const { iface, file } of interfaces.values()) {
    for (const name of definedTypes(iface.items)) {
      if (owner.has(name))
        fail(file, iface.line, `type ${name} is also defined in ${owner.get(name) ?? ""}; names are unique`);
      owner.set(name, iface.name);
    }
  }
  const types = new Map<string, TypeDef>();
  const model: InterfaceDef[] = [];
  // Shared types first, then host interfaces, then guest interfaces: the order of the output.
  const rank = (name: string) => ({ types: 0, import: 1, export: 2 })[full.get(name) ?? "types"];
  const ordered = [...interfaces.values()].sort((a, b) => rank(a.iface.name) - rank(b.iface.name));
  for (const { iface, file } of ordered) {
    const local = iface.docs.includes(LOCAL_MARKER);
    const visible = new Set(definedTypes(iface.items));
    for (const item of iface.items) {
      if (item.kind !== "use") continue;
      for (const name of item.names) {
        if (owner.get(name) !== item.iface) fail(file, item.line, `${item.iface} defines no type ${name}`);
        visible.add(name);
      }
    }
    const context: TypeContext = {
      file,
      local,
      where: iface.name,
      lookup: (name) => (visible.has(name) ? name : undefined),
    };
    const funcs: FuncDef[] = [];
    for (const item of iface.items) {
      if (item.kind === "use") continue;
      if (item.kind !== "func") {
        types.set(item.name, {
          name: item.name,
          iface: iface.name,
          docs: item.docs,
          body: typeBody(item, context, file),
        });
        continue;
      }
      const where = `${iface.name}.${item.name}`;
      const params = item.params.map((param) => ({
        name: param.name,
        docs: param.docs,
        type: resolveType(param.type, { ...context, where: `${where}(${param.name})` }),
      }));
      funcs.push({
        name: item.name,
        docs: item.docs,
        params,
        result: funcResult(item.result, { ...context, where }),
      });
      checkAsync(item, full.get(iface.name), (message) => fail(file, item.line, `${where}: ${message}`));
    }
    const role: InterfaceRole = full.get(iface.name) ?? "types";
    if (funcs.length > 0 && role === "types")
      fail(file, iface.line, `interface ${iface.name} has functions but is in no world`);
    if (funcs.length === 0 && role !== "types")
      fail(file, iface.line, `interface ${iface.name} has no functions; use it, do not import or export it`);
    if (local && role !== "import")
      fail(file, iface.line, `@local interface ${iface.name} must be an import`);
    const docs = iface.docs.filter((line) => line !== LOCAL_MARKER);
    model.push({ name: iface.name, docs, local, role, required: base.get(iface.name) === "export", funcs });
  }
  for (const name of full.keys()) {
    if (!interfaces.has(name)) throw new WitError(`world ${worldNames.full} names unknown interface ${name}`);
  }
  const [packageName = "", version = ""] = (files[0]?.packageId ?? "").split("@");
  return { packageName, version, interfaces: model, types: sortTypes(types) };
}
