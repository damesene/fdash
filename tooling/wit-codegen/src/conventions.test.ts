import { describe, expect, it } from "vitest";
import { generatePluginRuntime, loadModel } from "./generate.ts";
import { WitError } from "./wit-lexer.ts";

/** A package with the error type, a host interface `h` and a guest interface `g`. */
function wit(host: string, guest = "f: async func() -> result<_, plugin-error>;", types = ""): string {
  return `package t:p@0.1.0;
interface types {
  record plugin-error { message: string }
  ${types}
}
interface h {
  use types.{plugin-error};
  ${host}
}
interface g {
  use types.{plugin-error};
  ${guest}
}
world base { import h; export g; }
world plugin { include base; }
`;
}

function load(source: string) {
  return loadModel([{ name: "a.wit", source }]);
}

function rejection(source: string): string {
  try {
    load(source);
  } catch (error) {
    if (error instanceof WitError) return error.message;
    throw error;
  }
  return "accepted";
}

describe("WIT conventions (ADR-0023)", () => {
  it("accepts the minimal package and reads roles, version and docs", () => {
    const model = load(
      wit("/// Gets it.\nget: async func(key: string) -> result<option<string>, plugin-error>;"),
    );
    expect(model.packageName).toBe("t:p");
    expect(model.version).toBe("0.1.0");
    const host = model.interfaces.find((iface) => iface.name === "h");
    expect(host?.role).toBe("import");
    expect(host?.funcs[0]?.docs).toEqual(["Gets it."]);
    expect(model.interfaces.find((iface) => iface.name === "g")?.required).toBe(true);
    expect(model.interfaces.find((iface) => iface.name === "types")?.role).toBe("types");
  });

  it.each([
    ["tuple", "f: func(a: tuple<u32, u32>);", "tuple is outside the conventions"],
    ["f32", "f: func(a: f32);", "f32 is outside the conventions"],
    ["char", "f: func(a: char);", "char is outside the conventions"],
    ["stream", "f: func(a: stream<u8>);", "stream is outside the conventions"],
    ["future", "f: func(a: future<u32>);", "future is outside the conventions"],
    ["borrow", "f: func(a: borrow<x>);", "borrow is outside the conventions"],
    ["flags", "flags fl { a, b }", "flags is outside the conventions"],
    ["resource", "resource r;", "resource is outside the conventions"],
    ["bytes in a message", "f: func(a: list<u8>);", "list<u8> (bytes) is allowed only in @local interfaces"],
    ["option of option", "f: func(a: option<option<u32>>);", "option<option<T>> has no JSON form"],
    ["a plain return type", "f: func() -> u32;", "return result<T, plugin-error>"],
    ["result without an error", "f: func() -> result<u32>;", "return result<T, plugin-error>"],
    ["another error type", "f: func() -> result<u32, string>;", "the error type must be plugin-error"],
    [
      "result as a parameter",
      "f: func(a: result<u32, plugin-error>);",
      "result is allowed only as a function's return type",
    ],
    ["an unknown type", "f: func(a: thing);", "unknown type thing"],
    ["a keyword as a name", "list: func();", "keyword list used as a name; write %list"],
    [
      "a host function that answers without async",
      "f: func() -> result<_, plugin-error>;",
      "h.f: a host function with a result is async func",
    ],
    [
      "an async function without a result",
      "f: async func();",
      "h.f: without a result nobody waits; write func",
    ],
    ["feature gates", "@since(version = 0.1.0)\nf: func();", "feature gates are outside the conventions"],
    ["block comments", "/* no */ f: func();", "block comments are not supported"],
  ])("rejects %s", (_, item, message) => {
    expect(rejection(wit(item))).toContain(message);
  });

  it("wants every function of a plugin async, one-way ones too: its body may wait for the host", () => {
    expect(rejection(wit("f: func();", "f: func();"))).toContain("g.f: a plugin's functions are async func");
    expect(load(wit("f: func();", "f: async func();")).interfaces).toHaveLength(3);
  });

  it("allows bytes in an @local interface, which then has no wire methods", () => {
    const source = wit("f: async func() -> result<_, plugin-error>;").replace(
      "interface h {",
      "/// @local\ninterface h {",
    );
    const local = load(
      source.replace("f: async func() -> result<_, plugin-error>;\n}", "f: func(a: list<u8>);\n}"),
    );
    expect(local.interfaces.find((iface) => iface.name === "h")?.local).toBe(true);
    const methods = generatePluginRuntime([{ name: "a.wit", source }])
      .filter((file) => file.path.endsWith("methods.ts"))
      .map((file) => file.content)
      .join("\n");
    expect(methods).not.toContain('"h.f"');
    expect(methods).toContain('"g.f"');
  });

  it("rejects an @local interface that a plugin would export", () => {
    const source = wit("f: func();").replace("interface g {", "/// @local\ninterface g {");
    expect(rejection(source)).toContain("@local interface g must be an import");
  });

  it("rejects recursive types, which have no WIT or JSON Schema form", () => {
    expect(rejection(wit("record node { children: list<node> }\nf: func(a: node);"))).toContain(
      "recursive types: node -> node",
    );
  });

  it("rejects a type name defined in two interfaces (the TypeScript names are flat)", () => {
    expect(rejection(wit("record plugin-error { a: u32 }\nf: func();"))).toContain(
      "type plugin-error is also defined in types",
    );
  });

  it("rejects a json alias that is not text", () => {
    expect(rejection(wit("f: func();", undefined, "type json = u32;"))).toContain("json must alias string");
  });

  it("rejects functions outside every world and type-only interfaces inside one", () => {
    const orphan = wit("f: func();").replace(
      "world base { import h; export g; }",
      "world base { export g; }",
    );
    expect(rejection(orphan)).toContain("interface h has functions but is in no world");
    const typesOnly = wit("f: func();").replace("export g; }", "export g; import types; }");
    expect(rejection(typesOnly)).toContain("interface types has no functions");
  });

  it("rejects an interface both imported and exported", () => {
    expect(
      rejection(
        wit("f: func();").replace(
          "world plugin { include base; }",
          "world plugin { include base; import g; }",
        ),
      ),
    ).toContain("g is both imported and exported");
  });

  it("rejects files of different packages", () => {
    const other = { name: "b.wit", source: "package t:q@0.1.0;\ninterface x { type y = u32; }" };
    expect(() => loadModel([{ name: "a.wit", source: wit("f: func();") }, other])).toThrow(
      "package t:q@0.1.0 differs",
    );
  });

  it("rejects a use of a type the interface does not define", () => {
    expect(rejection(wit("use types.{nothing};\nf: func();"))).toContain("types defines no type nothing");
  });
});
