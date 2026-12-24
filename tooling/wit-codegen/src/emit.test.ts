import { describe, expect, it } from "vitest";
import { generatePluginRuntime } from "./generate.ts";
import { camel, pascal, typeName } from "./names.ts";
import { normalizeGenerated } from "./repository.ts";

const SOURCE = `package t:p@1.2.3;
interface types {
  type json = string;
  record plugin-error { message: string }
  /// A path piece.
  variant segment { text(string), raw(string), none }
  enum level { low, very-high }
  record item {
    name: segment,
    size: option<u64>,
    when: s64,
    tags: list<option<string>>,
    data: json,
  }
}
interface host-store {
  use types.{plugin-error, item, json};
  get: async func(key: string, limit: option<u32>) -> result<option<item>, plugin-error>;
  note: func(text: string);
}
interface handler {
  use types.{plugin-error, level};
  run: async func(level: level) -> result<_, plugin-error>;
}
world base { import host-store; export handler; }
world plugin { include base; }
`;

function generated(...suffixes: string[]): string {
  const files = generatePluginRuntime([{ name: "a.wit", source: SOURCE }]);
  return suffixes
    .map((suffix) => {
      const file = files.find((f) => f.path.endsWith(`/${suffix}`));
      if (file === undefined) throw new Error(`no ${suffix}`);
      return normalizeGenerated(file.content);
    })
    .join("");
}

const n = normalizeGenerated;

describe("names", () => {
  it("turn kebab-case into camelCase members and PascalCase types", () => {
    expect(camel("overwrite-if-newer")).toBe("overwriteIfNewer");
    expect(pascal("settings-validation")).toBe("SettingsValidation");
    expect(typeName("json")).toBe("JsonValue");
  });
});

describe("generated TypeScript types", () => {
  const types = generated("plugin-runtime-types.ts", "plugin-runtime-interfaces.ts");

  it("map records, options, 64-bit integers, lists and json", () => {
    expect(types).toContain(
      n(
        "export interface Item { name: Segment; size?: number | undefined; when: number; tags: (string | null)[]; data: JsonValue; }",
      ),
    );
    expect(types).toContain(n('export type Level = "low" | "veryHigh";'));
  });

  it("map variants to { tag, val } and keep their docs", () => {
    expect(types).toContain(
      n(
        '/** A path piece. */ export type Segment = { tag: "text"; val: string } | { tag: "raw"; val: string } | { tag: "none" };',
      ),
    );
  });

  it("make host functions asynchronous and guest functions either", () => {
    expect(types).toContain(n("get(key: string, limit?: number): Promise<Item | null>;"));
    expect(types).toContain(n("note(text: string): void"));
    expect(types).toContain(n("run(level: Level): void | Promise<void>"));
    expect(types).toContain(n("export interface PluginHostImports { hostStore: HostHostStore; }"));
    expect(types).toContain(n("export interface PluginGuestExports { handler: GuestHandler; }"));
  });
});

describe("generated zod schemas", () => {
  const schemas = generated("plugin-runtime-schemas.ts");

  it("give the JSON form with ranges and the json value", () => {
    expect(schemas).toContain(
      n(
        "export const ItemSchema = z.object({ name: SegmentSchema, size: z.int().min(0).optional(), when: z.int(), tags: z.array(z.string().nullable()), data: JsonValueSchema });",
      ),
    );
    expect(schemas).toContain(n("export const JsonValueSchema = z.json();"));
    expect(schemas).toContain(n('export const LevelSchema = z.enum(["low", "veryHigh"]);'));
    expect(schemas).toContain(
      n(
        'z.discriminatedUnion("tag", [z.object({ tag: z.literal("text"), val: z.string() }), z.object({ tag: z.literal("raw"), val: z.string() }), z.object({ tag: z.literal("none") })])',
      ),
    );
  });

  it("declare every type after the types it uses", () => {
    expect(schemas.indexOf("exportconstSegmentSchema")).toBeLessThan(
      schemas.indexOf("exportconstItemSchema"),
    );
  });
});

describe("generated methods", () => {
  const methods = generated(
    "plugin-runtime-methods.ts",
    "plugin-runtime-host-methods.ts",
    "plugin-runtime-guest-methods.ts",
  );

  it("name methods <interface>.<function> with named params and a result schema", () => {
    expect(methods).toContain(n('export const PLUGIN_RUNTIME_VERSION = "1.2.3";'));
    expect(methods).toContain(
      n(
        "export const HostStoreGetParamsSchema = z.object({ key: z.string(), limit: z.int().min(0).max(4294967295).optional() });",
      ),
    );
    expect(methods).toContain(n("export const HostStoreGetResultSchema = ItemSchema.nullable();"));
    expect(methods).toContain(
      n(
        '"hostStore.get": { interface: "hostStore", func: "get", params: ["key", "limit"], paramsSchema: HostStoreGetParamsSchema, resultSchema: HostStoreGetResultSchema',
      ),
    );
  });

  it("make a function without a result a notification and `_` a null result", () => {
    expect(methods).toContain(
      n(
        '"hostStore.note": { interface: "hostStore", func: "note", params: ["text"], paramsSchema: HostStoreNoteParamsSchema, resultSchema: null',
      ),
    );
    expect(methods).toContain(n("export const HandlerRunResultSchema = z.null();"));
  });
});

describe("normalizeGenerated", () => {
  it("forgives formatting only", () => {
    expect(n("type A =\n  | { a: 1, }\n  | B;")).toBe(n("type A = { a: 1 } | B;"));
    expect(n("const a = f(x, y);")).not.toBe(n("const a = f(x, z);"));
  });
});

describe("generated tables of the WebAssembly loader (ADR-0037)", () => {
  const shared = generated("plugin-runtime-component-types.ts");
  const host = generated("plugin-runtime-component-host.ts");
  const guest = generated("plugin-runtime-component-guest.ts");

  it("describe records, variants and enums with both names, aliases resolved", () => {
    expect(shared).toContain(
      n(`Item: { record: [
        ["name", { ref: "Segment" }],
        ["size", { option: "bigint" }],
        ["when", "bigint"],
        ["tags", { list: { option: "string" } }],
        ["data", "json"],
      ] }`),
    );
    expect(shared).toContain(
      n(
        `Segment: { variant: [["text", "text", "string"], ["raw", "raw", "string"], ["none", "none", null]] },`,
      ),
    );
    expect(shared).toContain(n(`Level: { enum: { low: "low", veryHigh: "very-high" } }`));
    expect(shared).not.toContain(n("JsonValue:"));
  });

  it("list every function with its WIT and TypeScript names, parameter and result types", () => {
    expect(host).toContain(
      n(`{ method: "hostStore.get", interface: "host-store", wit: "get", func: "get",
        params: ["string", { option: "int" }], result: { ok: { option: { ref: "Item" } } } }`),
    );
    expect(host).toContain(
      n(
        `{ method: "hostStore.note", interface: "host-store", wit: "note", func: "note", params: ["string"], result: null }`,
      ),
    );
    expect(guest).toContain(
      n(
        `{ method: "handler.run", interface: "handler", wit: "run", func: "run", params: [{ ref: "Level" }], result: { ok: null } }`,
      ),
    );
  });
});
