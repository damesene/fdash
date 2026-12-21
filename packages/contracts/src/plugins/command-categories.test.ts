import { describe, expect, it } from "vitest";
import {
  type CategorySource,
  categoryWarningText,
  resolveCommandCategories,
  titleFromId,
} from "./command-categories.ts";

interface Declared {
  readonly id: string;
  readonly title: string;
}

const source = (
  pluginId: string,
  declared: readonly Declared[],
  used: readonly string[],
): CategorySource<Declared> => ({ pluginId, declared, used });

describe("command categories", () => {
  it("gives a well-known category fdash's look, whatever a plugin declares", () => {
    const resolved = resolveCommandCategories([
      source("archive-zip", [{ id: "archive", title: "Zip things" }], ["archive"]),
    ]);
    expect(resolved.byId.get("archive")).toEqual({ kind: "wellKnown", id: "archive" });
    expect(resolved.warnings).toEqual([]);
  });

  it("lists only the categories plugins use or declare", () => {
    expect([...resolveCommandCategories([]).byId.keys()]).toEqual([]);
    const resolved = resolveCommandCategories([source("checksum", [], ["checksum"])]);
    expect([...resolved.byId.keys()]).toEqual(["checksum"]);
  });

  it("takes the first declaration by plugin id and warns about the others, in any load order", () => {
    const zeta = source("zeta", [{ id: "media", title: "Zeta media" }], ["media"]);
    const alpha = source("alpha", [{ id: "media", title: "Alpha media" }], []);
    for (const order of [
      [zeta, alpha],
      [alpha, zeta],
    ]) {
      const resolved = resolveCommandCategories(order);
      expect(resolved.byId.get("media")).toEqual({
        kind: "declared",
        id: "media",
        pluginId: "alpha",
        declaration: { id: "media", title: "Alpha media" },
      });
      expect(resolved.warnings).toEqual([
        { kind: "clash", categoryId: "media", pluginId: "zeta", winner: "alpha" },
      ]);
    }
  });

  it("lets a plugin name a category another plugin declares", () => {
    const resolved = resolveCommandCategories([
      source("b", [], ["media"]),
      source("a", [{ id: "media", title: "Media" }], []),
    ]);
    expect(resolved.byId.get("media")?.kind).toBe("declared");
    expect(resolved.warnings).toEqual([]);
  });

  it("makes a title from the id of an undeclared category and warns once with every plugin", () => {
    const resolved = resolveCommandCategories([
      source("b", [], ["my-tools", "my-tools"]),
      source("a", [], ["my-tools"]),
    ]);
    expect(resolved.byId.get("my-tools")).toEqual({ kind: "derived", id: "my-tools", title: "My tools" });
    expect(resolved.warnings).toEqual([
      { kind: "undeclared", categoryId: "my-tools", pluginIds: ["a", "b"] },
    ]);
    expect(
      categoryWarningText(
        resolved.warnings[0] ?? { kind: "clash", categoryId: "", pluginId: "", winner: "" },
      ),
    ).toContain("'my-tools' is not declared");
  });

  it("titles ids as words", () => {
    expect(titleFromId("archive")).toBe("Archive");
    expect(titleFromId("photo-tools-2")).toBe("Photo tools 2");
  });
});
