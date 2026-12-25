import type { FormSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { pageSettings } from "./page-settings.ts";

const schema: FormSchema = {
  type: "object",
  properties: {
    size: { type: "integer", default: 2048 },
    zoom: { type: "boolean", default: true },
    name: { type: "string" },
    key: { type: "string", secret: true, default: "none" },
  },
};

describe("the settings a page of a plugin gets", () => {
  it("have the default of each field that was never saved, but no secret", () => {
    expect(pageSettings({ schema, values: {} })).toEqual({ size: 2048, zoom: true });
  });

  it("have what was saved in place of the defaults", () => {
    const values = { zoom: false, name: "x" };
    expect(pageSettings({ schema, values })).toEqual({ size: 2048, zoom: false, name: "x" });
  });
});
