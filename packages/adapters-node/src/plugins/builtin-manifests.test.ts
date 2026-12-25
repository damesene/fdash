import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateWhen, isWellKnownCategory, parseWhen, type WhenValue, whenKeys } from "@fdash-app/contracts";
import { hexBytes, probeContent } from "@fdash-app/domain";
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
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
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

/** What a file command may act on, as the web UI's when context describes it. */
const TARGETS: readonly Readonly<Record<string, WhenValue>>[] = [
  { targetCount: 0, targetKinds: [], targetExtensions: [], allFiles: false, allFolders: false },
  ...[".zip", ".txt", ".pdf", ".png", ""].map((extension) => ({
    targetCount: 1,
    targetKinds: ["file"],
    targetExtensions: [extension],
    allFiles: true,
    allFolders: false,
  })),
  { targetCount: 1, targetKinds: ["directory"], targetExtensions: [""], allFiles: false, allFolders: true },
  {
    targetCount: 2,
    targetKinds: ["file", "directory"],
    targetExtensions: [".zip", ""],
    allFiles: false,
    allFolders: false,
  },
];
const FOLDERS: readonly Readonly<Record<string, WhenValue>>[] = [
  { inFolder: true, inMount: false, rootWritable: true, folderWritable: true },
  { inFolder: true, inMount: false, rootWritable: false, folderWritable: false },
  { inFolder: true, inMount: true, rootWritable: true, folderWritable: false },
  { inFolder: false, inMount: false, rootWritable: false, folderWritable: false },
];
/** The deployments of brief 14.1 item 7: their `host` and platform capability keys. */
const DEPLOYMENTS = {
  server: {
    host: "server",
    canOpenWithSystem: false,
    canRevealInOs: false,
    canDragOut: false,
    canUseSystemTrash: false,
  },
  desktop: {
    host: "desktop",
    canOpenWithSystem: true,
    canRevealInOs: true,
    canDragOut: true,
    canUseSystemTrash: true,
  },
} as const;

describe("built-in plugin commands on every deployment (brief 14.1 items 7 and 9)", () => {
  const commands = readdirSync(plugins, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .flatMap((entry) => {
      const manifest = manifestFromJson(
        JSON.parse(readFileSync(join(plugins, entry.name, "manifest.json"), "utf8")),
      );
      return manifest.ok ? manifest.value.contributes.commands : [];
    });

  it("finds the built-in commands", () => {
    expect(commands.length).toBeGreaterThan(0);
  });

  it.each(commands.map((command) => [command.id, command] as const))(
    "%s shows where it applies, alike on the server and on the desktop",
    (_id, command) => {
      const clauses = [command.when, ...command.variants.map((variant) => variant.when)].flatMap((source) =>
        source === undefined ? [] : [source],
      );
      const parsed = clauses.map((source) => {
        const expression = parseWhen(source);
        if (!expression.ok) throw new Error(`${command.id}: ${source}`);
        // A built-in plugin is the same everywhere: no clause asks where the core runs.
        expect(whenKeys(expression.value).filter((key) => key === "host" || key.startsWith("can"))).toEqual(
          [],
        );
        return expression.value;
      });
      let shownSomewhere = parsed.length === 0;
      for (const targets of TARGETS) {
        for (const folder of FOLDERS) {
          const shown = Object.values(DEPLOYMENTS).map((deployment) => {
            const context: Readonly<Record<string, WhenValue>> = {
              ...targets,
              ...folder,
              ...deployment,
              layout: "dual",
              input: "fine",
              pointer: "fine",
            };
            return parsed.map((expression) => evaluateWhen(expression, (key) => context[key]));
          });
          expect(shown[0], JSON.stringify({ targets, folder })).toEqual(shown[1]);
          if (shown[0]?.[0] === true) shownSomewhere = true;
        }
      }
      expect(shownSomewhere).toBe(true);
    },
  );
});

describe("the default file types' content rules (ADR-0034)", () => {
  const manifest = manifestFromJson(
    JSON.parse(readFileSync(join(plugins, "file-types", "manifest.json"), "utf8")),
  );
  const types = manifest.ok ? manifest.value.contributes.fileTypes : [];
  /** The candidates as the core builds them: the types declaring the extension, else all. */
  const probe = (extension: string, head: Uint8Array) => {
    const claiming = types.filter((type) => type.extensions.includes(extension));
    return probeContent(
      head,
      (claiming.length > 0 ? claiming : types).map((type) => ({
        id: type.id,
        rules: type.content.map((rule) =>
          rule.magic === undefined
            ? { kind: "text" as const, priority: rule.priority }
            : {
                kind: "magic" as const,
                priority: rule.priority,
                magic: rule.magic.map((part) => ({ offset: part.offset, bytes: hexBytes(part.hex) })),
              },
        ),
      })),
    );
  };
  const bytes = (...parts: [number, number[]][]) => {
    const head = new Uint8Array(600);
    for (const [at, values] of parts) head.set(values, at);
    return head;
  };

  it("tells an MPEG transport stream from TypeScript, and types files without an extension", () => {
    expect(probe(".ts", bytes([0, [0x47]], [188, [0x47]], [376, [0x47]]))).toBe("video");
    expect(probe(".ts", new TextEncoder().encode("export const answer = 42;\n"))).toBe("text");
    expect(probe("", new TextEncoder().encode("Read me first.\n"))).toBe("text");
    expect(probe("", bytes([0, [0xff, 0xd8, 0xff]]))).toBe("image");
    expect(probe("", bytes([0, [0x25, 0x50, 0x44, 0x46]]))).toBe("document");
    expect(probe("", bytes([0, [0x50, 0x4b, 0x03, 0x04]]))).toBe("archive");
    expect(probe("", bytes([0, [0x52, 0x49, 0x46, 0x46]], [8, [0x57, 0x45, 0x42, 0x50]]))).toBe("image");
    expect(probe("", bytes())).toBeUndefined();
  });
});
