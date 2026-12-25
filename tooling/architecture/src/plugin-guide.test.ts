import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_API_VERSIONS, PLUGIN_CAPABILITIES, PluginManifestSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";

/**
 * The plugin authoring guide (`docs/plugins.md`, brief 15.5) cannot drift from the code: its
 * manifest reference lists exactly the fields of the manifest's JSON Schema, each marked required
 * exactly when the schema requires it, its capability table lists every capability, and it names
 * the versions of the plugin API fdash implements.
 */
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const guide = readFileSync(join(repo, "docs", "plugins.md"), "utf8");

/** Fields holding a form schema, described once in the guide's "Form schemas" section. */
const FORM_FIELDS = new Set(["settings", "form", "schema"]);

interface JsonSchemaNode {
  readonly $ref?: string;
  readonly type?: string;
  readonly properties?: Readonly<Record<string, JsonSchemaNode>>;
  readonly required?: readonly string[];
  readonly items?: JsonSchemaNode;
  readonly $defs?: Readonly<Record<string, JsonSchemaNode>>;
}

/** Every field of a JSON Schema as `a.b[].c`, with whether it is required, in schema order. */
function schemaFields(schema: JsonSchemaNode): string[] {
  const fields: string[] = [];
  const definitions = schema.$defs ?? {};
  const resolve = (node: JsonSchemaNode) =>
    node.$ref === undefined ? node : (definitions[node.$ref.split("/").at(-1) ?? ""] ?? {});
  const walk = (raw: JsonSchemaNode, prefix: string) => {
    const node = resolve(raw);
    if (node.type === "array" && node.items !== undefined) walk(node.items, `${prefix}[]`);
    for (const [name, child] of Object.entries(node.properties ?? {})) {
      const path = prefix === "" ? name : `${prefix}.${name}`;
      fields.push(`${path}${node.required?.includes(name) === true ? " (required)" : ""}`);
      if (!FORM_FIELDS.has(name)) walk(child, path);
    }
  };
  walk(schema, "");
  return fields;
}

/** The text of the section `## <title>` up to the next `## ` heading. */
function section(markdown: string, title: string): string {
  const start = markdown.indexOf(`\n## ${title}\n`);
  if (start < 0) return "";
  const end = markdown.indexOf("\n## ", start + 1);
  return markdown.slice(start, end < 0 ? undefined : end);
}

/** The rows of the guide's manifest reference table in the same form. */
function guideFields(markdown: string): string[] {
  return [...section(markdown, "Manifest reference").matchAll(/^\| *`([^`]+)` *\| *(yes)? *\|/gm)].map(
    ([, path, required]) => `${path}${required === undefined ? "" : " (required)"}`,
  );
}

const manifestSchema = z.toJSONSchema(PluginManifestSchema, { io: "input" }) as JsonSchemaNode;

describe("plugin authoring guide (docs/plugins.md)", () => {
  it("documents every manifest field, and only those, with the schema's required flag", () => {
    const fields = schemaFields(manifestSchema);
    expect(fields.length).toBeGreaterThan(80);
    expect(guideFields(guide)).toEqual(fields);
  });

  it("lists every capability and the versions of the plugin API fdash implements", () => {
    const table = [
      ...section(guide, "Capabilities").matchAll(/^\| `([a-z0-9.]+)`(?:, `([a-z0-9.]+)`)? +\|/gm),
    ].flatMap(([, first, second]) => (second === undefined ? [first] : [first, second]));
    expect([...table].sort()).toEqual([...PLUGIN_CAPABILITIES].sort());
    expect(guide).toContain(`\`PLUGIN_API_VERSIONS\`: ${PLUGIN_API_VERSIONS.join(", ")}`);
  });

  it("detects a missing, an extra and a wrongly flagged field", () => {
    const schema: JsonSchemaNode = {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        list: {
          type: "array",
          items: { type: "object", required: ["a"], properties: { a: { type: "string" } } },
        },
      },
    };
    expect(schemaFields(schema)).toEqual(["id (required)", "list", "list[].a (required)"]);
    const markdown =
      "\n## Manifest reference\n\n| `id` |  | x |\n| `list` |  | x |\n| `other` | yes | x |\n\n## Next\n";
    expect(guideFields(markdown)).toEqual(["id", "list", "other (required)"]);
    expect(guideFields(markdown)).not.toEqual(schemaFields(schema));
  });
});
