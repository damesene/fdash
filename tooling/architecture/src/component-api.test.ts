import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ALLOWED_FIELDS, componentApiViolations } from "./component-api.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const UI_KIT = "packages/ui-kit/src";

const files = readdirSync(join(repo, UI_KIT))
  .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
  .map((name) => `${UI_KIT}/${name}`);
const read = (file: string) => readFileSync(join(repo, file), "utf8");

describe("ui-kit component API", () => {
  it("names the accessible name label, visible text text and item ids id", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.flatMap((file) => componentApiViolations(file, read(file)))).toEqual([]);
  });

  it("allows only fields that still exist", () => {
    const sources = files.map(read).join("\n");
    for (const entry of Object.keys(ALLOWED_FIELDS)) {
      const [owner, field] = entry.split(".");
      expect(sources, entry).toMatch(
        new RegExp(`export (?:interface|type) ${owner}\\b[^]*?readonly ${field}\\??:`),
      );
    }
  });

  it("fails on name, title or key as a string field and on any commandId", () => {
    const source = [
      "export interface ChipProps {",
      "  readonly name: string;",
      "  readonly title?: string | undefined;",
      "  readonly icon: { readonly name: IconName };",
      "}",
      "export interface ChipAction { readonly key: string; readonly commandId: string }",
      "export function Chip(props: { readonly title: string }) {}",
      "interface Inner { readonly name: string }",
      "export interface DialogProps { readonly title: string }",
    ].join("\n");
    expect(componentApiViolations("packages/ui-kit/src/chip.tsx", source)).toEqual([
      "packages/ui-kit/src/chip.tsx:2: ChipProps.name: `name` as a string field: use `label` (accessible name) or `text` (visible text)",
      "packages/ui-kit/src/chip.tsx:3: ChipProps.title: `title` as a string field: use `label` (accessible name) or `text` (visible text)",
      "packages/ui-kit/src/chip.tsx:6: ChipAction.key: `key` as a string field: an item's id is `id`",
      "packages/ui-kit/src/chip.tsx:6: ChipAction.commandId: `commandId`: ui-kit knows no commands; name the field `id`",
      "packages/ui-kit/src/chip.tsx:7: Chip.title: `title` as a string field: use `label` (accessible name) or `text` (visible text)",
    ]);
  });
});
