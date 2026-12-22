import type { PluginDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { columnBlocks, columnCellText, pluginColumns } from "./plugin-columns.ts";

const plugin = (id: string, status: PluginDto["status"], columns: PluginDto["columns"]): PluginDto => ({
  id,
  name: id,
  version: "1.0.0",
  source: "installed",
  status,
  permissions: { fs: "read", network: [] },
  commands: [],
  ...(columns === undefined ? {} : { columns }),
});

describe("plugin columns", () => {
  it("lists the columns of enabled plugins only", () => {
    const year = { id: "movies.year", title: "Year", type: "number" } as const;
    expect(
      pluginColumns([
        plugin("movies", "enabled", [year]),
        plugin("off", "disabled", [year]),
        plugin("x", "enabled", undefined),
      ]),
    ).toEqual([{ id: "movies.year", pluginId: "movies", title: "Year", type: "number" }]);
  });

  it("asks for the blocks of rows on screen", () => {
    expect(columnBlocks(0, 40)).toEqual([0]);
    expect(columnBlocks(45, 120)).toEqual([0, 1, 2]);
    expect(columnBlocks(10, 10)).toEqual([]);
  });

  it("shows a value by the column's type, and nothing for a value of another type", () => {
    const format = { number: (n: number) => `n${n}`, date: (ms: number) => `d${ms}` };
    const column = (type: "text" | "number" | "date" | "badge") => ({
      id: "p.c",
      pluginId: "p",
      title: "C",
      type,
    });
    expect(columnCellText(column("number"), 2001, format)).toBe("n2001");
    expect(columnCellText(column("date"), 5, format)).toBe("d5");
    expect(columnCellText(column("text"), "Drama", format)).toBe("Drama");
    expect(columnCellText(column("badge"), 3, format)).toBe("");
    expect(columnCellText(column("number"), "x", format)).toBe("");
    expect(columnCellText(column("text"), null, format)).toBe("");
  });
});
