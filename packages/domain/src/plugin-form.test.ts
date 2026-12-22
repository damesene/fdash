import { describe, expect, it } from "vitest";
import { checkFormValues, type FormSchema, formDefaults, secretFields } from "./plugin-form.ts";

const schema: FormSchema = {
  type: "object",
  properties: {
    name: { type: "string", minLength: 1, maxLength: 8 },
    level: { type: "integer", minimum: 0, maximum: 9, default: 6 },
    ratio: { type: "number" },
    fast: { type: "boolean", default: false },
    mode: { type: "string", enum: ["a", "b"], default: "a" },
    tags: { type: "array", items: { type: "string", enum: ["x", "y"] } },
    apiKey: { type: "string", secret: true },
  },
  required: ["name"],
};

function problems(input: unknown, partial = false) {
  const checked = checkFormValues(schema, input, { partial });
  return checked.ok ? [] : checked.error.details?.problems;
}

describe("checkFormValues", () => {
  it("answers the values a schema allows", () => {
    const values = { name: "ab", level: 3, ratio: 0.5, fast: true, mode: "b", tags: ["y"], apiKey: "k" };
    expect(checkFormValues(schema, values)).toEqual({ ok: true, value: values });
  });

  it("refuses wrong types, ranges, choices and unknown fields, one problem per field", () => {
    expect(problems({ name: "", level: 2.5, ratio: "1", fast: 1, mode: "c", tags: ["z"], other: 1 })).toEqual(
      [
        { key: "name", message: "At least 1 character" },
        { key: "level", message: "A whole number is expected" },
        { key: "ratio", message: "A number is expected" },
        { key: "fast", message: "Yes or no is expected" },
        { key: "mode", message: "Not one of the choices" },
        { key: "tags", message: "Not a choice: z" },
        { key: "other", message: "Unknown field" },
      ],
    );
    expect(problems({ name: "x", level: 10 })).toEqual([{ key: "level", message: "At most 9" }]);
    expect(problems({ name: "x", ratio: Number.NaN })).toEqual([
      { key: "ratio", message: "A number is expected" },
    ]);
    expect(problems([])).toEqual([]);
    expect(checkFormValues(schema, null).ok).toBe(false);
  });

  it("requires the required fields unless the check is partial", () => {
    expect(problems({ level: 1 })).toEqual([{ key: "name", message: "Required" }]);
    expect(problems({ level: 1 }, true)).toEqual([]);
  });

  it("does not take inherited names as fields", () => {
    expect(problems({ name: "x", toString: "y" })).toEqual([{ key: "toString", message: "Unknown field" }]);
  });
});

describe("formDefaults and secretFields", () => {
  it("lists the declared defaults and the secret fields", () => {
    expect(formDefaults(schema)).toEqual({ level: 6, fast: false, mode: "a" });
    expect(secretFields(schema)).toEqual(["apiKey"]);
  });
});
