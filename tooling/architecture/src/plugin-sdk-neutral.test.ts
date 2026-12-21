import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { nodeTypeUsages, sdkSurfaceFiles } from "./plugin-sdk-neutral.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

describe("plugin SDK is core-language neutral (ADR-0023)", () => {
  it("reaches the generated runtime interface and the contracts it re-exports", () => {
    const files = sdkSurfaceFiles(repo);
    expect(files).toContain("packages/plugin-sdk/src/generated/runtime-types.ts");
    expect(files).toContain("packages/contracts/src/generated/plugin-runtime-types.ts");
    expect(files).toContain("packages/contracts/src/plugins/manifest.ts");
  });

  it("exposes no Node types or Node modules", () => {
    const usages = sdkSurfaceFiles(repo).flatMap((file) =>
      nodeTypeUsages(readFileSync(join(repo, file), "utf8")).map((usage) => `${file}: ${usage}`),
    );
    expect(usages).toEqual([]);
  });

  it("detects a violation", () => {
    expect(nodeTypeUsages("export type Chunk = Buffer;")).toEqual(["Buffer"]);
    expect(nodeTypeUsages("let t: NodeJS.Timeout;")).toEqual(["NodeJS.*"]);
    expect(nodeTypeUsages('import { EventEmitter } from "node:events";')).toEqual([
      "import of node:events",
      "EventEmitter",
    ]);
    expect(nodeTypeUsages('import type { Readable } from "stream";')).toEqual([
      "import of stream",
      "a Node stream class",
    ]);
    expect(nodeTypeUsages('/// <reference types="node" />')).toEqual(["/// <reference types=node>"]);
    expect(nodeTypeUsages('/** A stream of bytes (not a Buffer). */ const a = "Buffer";')).toEqual([]);
    expect(nodeTypeUsages("read(): Promise<Uint8Array>;")).toEqual([]);
  });
});
