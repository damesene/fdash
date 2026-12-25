import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FRAME_PRIMITIVE, pluginFrameViolations } from "./plugin-frames.ts";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";

/** Frames of plugin pages are made and drawn at one place (ADR-0038). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const sources = ["packages/ui-kit/src", "packages/web-core/src", "apps/web/src"].flatMap((root) =>
  readdirSync(join(repo, root), { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => repoPath(repo, join(repo, root, name))),
);

describe("plugin frames", () => {
  it("are made by PluginFrame and drawn by the frame layer only", async () => {
    expect(sources).toContain(FRAME_PRIMITIVE);
    expect(
      (await readSources(sources)).flatMap(({ file, source }) => pluginFrameViolations(file, source)),
    ).toEqual([]);
  });

  it("fail the check when another file makes or draws one", () => {
    const makes = [
      'export const a = <iframe src="x" />;',
      "export const b = <iframe></iframe>;",
      'export const c = document.createElement("iframe");',
      'export const d = createElement("iframe", {});',
    ].join("\n");
    const lines = (file: string, source: string) =>
      pluginFrameViolations(file, source).map((violation) => violation.split(":")[1]);
    expect(lines("apps/web/src/ui/x.tsx", makes)).toEqual(["1", "2", "3", "4"]);
    expect(lines("apps/web/src/features/frames/x.tsx", makes)).toHaveLength(4);
    expect(lines(FRAME_PRIMITIVE, makes)).toEqual([]);
    const draws = 'import { PluginFrame } from "@fdash-app/ui-kit";\nexport const e = <PluginFrame />;';
    expect(lines("apps/web/src/ui/x.tsx", draws)).toEqual(["1", "2"]);
    expect(lines("apps/web/src/features/frames/x.tsx", draws)).toEqual([]);
    expect(lines("apps/web/src/ui/x.tsx", "export const f = <FrameSlot />;")).toEqual([]);
  });
});
