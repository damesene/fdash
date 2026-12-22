import { domainError } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { discovered, testPluginManifest } from "../testing/plugin-fakes.ts";
import { buildCatalog } from "./plugin-catalog.ts";

const offer = { sdkVersions: ["0.1.0"], capabilities: [] };

describe("plugin catalog", () => {
  it("enables plugins without a stored record and applies stored choices", () => {
    const catalog = buildCatalog(
      [
        discovered(testPluginManifest("a")),
        discovered(testPluginManifest("b")),
        discovered(testPluginManifest("c")),
      ],
      [
        { id: "b", enabled: false, disabledBy: "owner", reason: "Disabled by the owner", crashCount: 0 },
        { id: "c", enabled: false, disabledBy: "crashes", reason: "3 crashes", crashCount: 3 },
      ],
      offer,
    );
    expect(catalog.map(({ view }) => [view.id, view.status, view.reason])).toEqual([
      ["a", "enabled", undefined],
      ["b", "disabled", "Disabled by the owner"],
      ["c", "autoDisabled", "3 crashes"],
    ]);
  });

  it("lists the download formats of a plugin: its operations with the download role", () => {
    const zip = { label: "Zip archive", extension: ".zip", mime: "application/zip" };
    const base = testPluginManifest("archive-zip");
    const [entry] = buildCatalog(
      [
        discovered(
          testPluginManifest("archive-zip", {
            capabilities: { requires: [], uses: ["operation.download"] },
            contributes: {
              ...base.contributes,
              operations: [
                { id: "pack", title: "Pack", output: "file", download: zip },
                { id: "unpack", title: "Unpack", output: "directory" },
              ],
            },
          }),
        ),
      ],
      [],
      offer,
    );
    expect(entry?.view.status).toBe("enabled");
    expect(entry?.view.downloads).toEqual([{ operationId: "pack", ...zip }]);
  });

  it("lists unreadable packages as failed with their problem", () => {
    const [entry] = buildCatalog(
      [
        {
          kind: "invalid",
          source: "installed",
          location: "/config/plugins/broken/1.0.0",
          folderId: "broken",
          version: "1.0.0",
          problem: domainError("VALIDATION_ERROR", "manifest.json: name is required"),
        },
      ],
      [],
      offer,
    );
    expect(entry?.view).toMatchObject({
      id: "broken",
      name: "broken",
      version: "1.0.0",
      status: "failed",
      reason: "manifest.json: name is required",
      permissions: { fs: "none", network: [] },
    });
    expect(entry?.manifest).toBeUndefined();
  });

  it("fails a plugin that does not fit this fdash, whatever the owner chose", () => {
    const [entry] = buildCatalog(
      [discovered(testPluginManifest("a", { sdk: "^2.0.0" }))],
      [{ id: "a", enabled: false, disabledBy: "owner", crashCount: 0 }],
      offer,
    );
    expect(entry?.view.status).toBe("failed");
    expect(entry?.view.reason).toContain("requires SDK ^2.0.0");
  });

  it("keeps the built-in plugin when an installed one has the same id", () => {
    const catalog = buildCatalog(
      [
        discovered(testPluginManifest("text")),
        discovered(testPluginManifest("text", { version: "9.0.0" }), "installed"),
      ],
      [],
      offer,
    );
    expect(catalog.map(({ view }) => [view.source, view.status])).toEqual([
      ["builtin", "enabled"],
      ["installed", "failed"],
    ]);
    expect(catalog[1]?.view.reason).toBe("the id 'text' belongs to a built-in plugin");
  });
});
