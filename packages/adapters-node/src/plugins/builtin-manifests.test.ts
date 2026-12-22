import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isWellKnownCategory } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { manifestFromJson, unknownWhenKeys } from "./manifest-mapping.ts";
import { sanitizeSvgIcon } from "./svg-icon.ts";

/**
 * The built-in plugins' manifests (brief 8.3) load, their when clauses read only keys this fdash
 * knows (ADR-0025), so no command of a built-in plugin is hidden by a typo, and every command and
 * file type has an icon the sanitiser accepts (ADR-0026, OQ-7). Their commands' categories are
 * fdash's well-known ones (owner decision 2026-12-21), so they draw with translated titles.
 */
const plugins = fileURLToPath(new URL("../../../../plugins/", import.meta.url));

describe("built-in plugin manifests", () => {
  const ids = readdirSync(plugins, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  it.each(ids)("%s loads and reads only known context keys", (id) => {
    const manifest = manifestFromJson(JSON.parse(readFileSync(join(plugins, id, "manifest.json"), "utf8")));
    expect(manifest.ok && unknownWhenKeys(manifest.value)).toEqual([]);
    for (const command of manifest.ok ? manifest.value.contributes.commands : []) {
      expect(command.icon, command.id).toBeDefined();
      const icon = readFileSync(join(plugins, id, ...(command.icon ?? "").split("/")));
      expect(sanitizeSvgIcon(icon).ok, command.icon).toBe(true);
      expect(command.category === undefined || isWellKnownCategory(command.category), command.id).toBe(true);
    }
    for (const fileType of manifest.ok ? manifest.value.contributes.fileTypes : []) {
      const icon = readFileSync(join(plugins, id, ...fileType.icon.split("/")));
      expect(sanitizeSvgIcon(icon).ok, fileType.icon).toBe(true);
    }
  });
});
