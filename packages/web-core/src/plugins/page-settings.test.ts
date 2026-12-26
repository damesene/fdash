import type { FormSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { pageSettings, pageSettingsProblem } from "./page-settings.ts";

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
  const sets = { phone: {} };

  it("have the default of each field that was never saved, but no secret", () => {
    expect(pageSettings({ schema, values: {}, sets }, "computer")).toEqual({ size: 2048, zoom: true });
  });

  it("have what was saved in place of the defaults", () => {
    const values = { zoom: false, name: "x" };
    expect(pageSettings({ schema, values, sets }, "computer")).toEqual({
      size: 2048,
      zoom: false,
      name: "x",
    });
  });

  it("have on a phone what differs there", () => {
    const stored = { schema, values: { zoom: false, name: "x" }, sets: { phone: { size: 512, zoom: true } } };
    expect(pageSettings(stored, "phone")).toEqual({ size: 512, zoom: true, name: "x" });
    expect(pageSettings(stored, "computer")).toEqual({ size: 2048, zoom: false, name: "x" });
  });
});

describe("the settings a page may save", () => {
  it("are those its plugin declares and that are not secret", () => {
    expect(pageSettingsProblem({ schema }, { size: 1, zoom: false })).toBeUndefined();
    expect(pageSettingsProblem({ schema }, { size: 1, key: "k" })).toContain("key");
    for (const id of ["other", "toString"]) {
      expect(pageSettingsProblem({ schema }, { [id]: 1 })).toContain(id);
    }
  });
});
