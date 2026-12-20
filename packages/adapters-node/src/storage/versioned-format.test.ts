import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineVersionedFormat } from "./versioned-format.ts";

const format = defineVersionedFormat({
  name: "settings",
  schema: z.strictObject({ theme: z.enum(["light", "dark"]), fontSize: z.int() }),
  currentVersion: 2,
  migrations: {
    // v0 (unversioned): { dark: boolean }
    0: (doc) => ({ theme: doc.dark === true ? "dark" : "light" }),
    // v1 -> v2: font size added
    1: (doc) => ({ ...doc, fontSize: 14 }),
  },
});

describe("versioned stored formats", () => {
  it("writes the current schemaVersion and reads it back", () => {
    const encoded = format.encode({ theme: "dark", fontSize: 12 });
    expect(encoded).toEqual({ schemaVersion: 2, theme: "dark", fontSize: 12 });
    expect(format.decode(JSON.parse(JSON.stringify(encoded)))).toEqual({
      ok: true,
      value: { theme: "dark", fontSize: 12 },
    });
  });

  it("migrates older versions step by step, unversioned data as version 0", () => {
    expect(format.decode({ dark: true })).toEqual({
      ok: true,
      value: { theme: "dark", fontSize: 14 },
      migratedFrom: 0,
    });
    expect(format.decode({ schemaVersion: 1, theme: "light" })).toEqual({
      ok: true,
      value: { theme: "light", fontSize: 14 },
      migratedFrom: 1,
    });
  });

  it("names the format and the problem when data cannot be read", () => {
    const newer = format.decode({ schemaVersion: 3, theme: "dark", fontSize: 1 });
    expect(!newer.ok && newer.error.message).toBe(
      "settings: schemaVersion 3 is newer than this fdash build reads (2)",
    );
    const broken = format.decode({ schemaVersion: 2, theme: "blue", fontSize: 1 });
    expect(!broken.ok && broken.error.message).toMatch(/^settings: invalid data \(theme:/);
    expect(format.decode([]).ok).toBe(false);
    expect(format.decode({ schemaVersion: "2" }).ok).toBe(false);
  });
});
