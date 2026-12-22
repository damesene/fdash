import type { FormSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { clearedSecretOf, formAnswer, formDraft, formFields } from "./plugin-form.ts";

const schema: FormSchema = {
  type: "object",
  properties: {
    name: { type: "string", title: "Archive name", default: "a.zip" },
    level: { type: "integer", title: "Level", minimum: 0, maximum: 9 },
    fast: { type: "boolean" },
    mode: { type: "string", enum: ["store", "deflate"] },
    tags: { type: "array", items: { type: "string", enum: ["x", "y"] } },
    lines: { type: "array", items: { type: "string" } },
    apiKey: { type: "string", title: "API key", secret: true },
  },
  required: ["name"],
};

describe("formFields", () => {
  it("describes each field by its schema, in order", () => {
    expect(formFields(schema).map((field) => [field.id, field.kind, field.label, field.required])).toEqual([
      ["name", "text", "Archive name", true],
      ["level", "integer", "Level", false],
      ["fast", "toggle", "fast", false],
      ["mode", "choice", "mode", false],
      ["tags", "choices", "tags", false],
      ["lines", "lines", "lines", false],
      ["apiKey", "text", "API key", false],
    ]);
  });

  it("makes secret settings write-only, with a remove toggle once stored", () => {
    expect(formFields(schema, { apiKey: false }).at(-1)).toMatchObject({ kind: "secret", secretSet: false });
    const fields = formFields(schema, { apiKey: true });
    expect(fields.slice(-2).map((field) => [field.id, field.kind])).toEqual([
      ["apiKey", "secret"],
      ["apiKey:clear", "toggle"],
    ]);
    expect(clearedSecretOf("apiKey:clear")).toBe("apiKey");
    expect(clearedSecretOf("apiKey")).toBeUndefined();
  });
});

describe("formDraft and formAnswer", () => {
  it("starts from values, else defaults, and sends a form's typed values", () => {
    const draft = formDraft(schema, { level: 5 });
    expect(draft).toMatchObject({ name: "a.zip", level: "5", fast: false, mode: "", tags: [], apiKey: "" });
    expect(formAnswer(schema, { ...draft, mode: "store", tags: ["y"] }, "form")).toEqual({
      values: { name: "a.zip", level: 5, fast: false, mode: "store", tags: ["y"], lines: [] },
      problems: {},
    });
  });

  it("refuses an empty required field and a number that is not one", () => {
    const draft = formDraft(schema);
    expect(formAnswer(schema, { ...draft, name: "", level: "1.5" }, "form").problems).toEqual({
      name: "required",
      level: "integer",
    });
    expect(formAnswer(schema, { ...draft, level: "x" }, "form").problems).toEqual({ level: "number" });
  });

  it("sends only changed settings, null for emptied fields, and secrets only when typed or removed", () => {
    const initial = formDraft(schema, { name: "b.zip", level: 3 });
    expect(formAnswer(schema, initial, "settings", initial)).toEqual({ values: {}, problems: {} });
    expect(formAnswer(schema, { ...initial, level: "", apiKey: "k" }, "settings", initial).values).toEqual({
      level: null,
      apiKey: "k",
    });
    expect(formAnswer(schema, { ...initial, "apiKey:clear": true }, "settings", initial).values).toEqual({
      apiKey: null,
    });
  });
});
