import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join } from "node:path";
import { repoPath } from "./repo-path.ts";

/**
 * The plugin SDK stays core-language neutral (owner 2026-12-21, ADR-0023): a later core in another
 * language must keep plugins working, so nothing a plugin programs against may be a Node type. The
 * public surface is every file reachable through imports and re-exports from the SDK entry points
 * (`server`, `web`, `testing`), across `@fdash-app/contracts`. Both packages compile without `@types/node`, so a
 * Node type can only arrive through an import, or as a name the scan below rejects.
 */

const SDK_ENTRIES = [
  "packages/plugin-sdk/src/server.ts",
  "packages/plugin-sdk/src/web.ts",
  "packages/plugin-sdk/src/testing.ts",
] as const;

const WORKSPACE_ENTRIES: Readonly<Record<string, string>> = {
  "@fdash-app/contracts": "packages/contracts/src/index.ts",
};

const NODE_SPECIFIERS = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)]);

/** Node-only types and globals; checked in code with comments and strings removed. */
const NODE_TYPES: readonly [RegExp, string][] = [
  [/\bBuffer\b/, "Buffer"],
  [/\bNodeJS\./, "NodeJS.*"],
  [/\bEventEmitter\b/, "EventEmitter"],
  [/\b(?:Readable|Writable|Duplex|Transform|PassThrough)(?:Stream)?\b/, "a Node stream class"],
];

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

function code(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
}

/** Node types and Node module imports in one file's text. */
export function nodeTypeUsages(text: string): string[] {
  const found: string[] = [];
  for (const [, specifier] of text.matchAll(IMPORT)) {
    if (specifier !== undefined && NODE_SPECIFIERS.has(specifier)) found.push(`import of ${specifier}`);
  }
  if (/\/\/\/\s*<reference\s+types\s*=\s*["']node["']/.test(text)) found.push("/// <reference types=node>");
  const stripped = code(text);
  for (const [pattern, label] of NODE_TYPES) if (pattern.test(stripped)) found.push(label);
  return found;
}

/** Repository-relative files reachable from the SDK entry points (workspace code only). */
export function sdkSurfaceFiles(root: string): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(join(root, file), "utf8");
    for (const [, specifier] of text.matchAll(IMPORT)) {
      if (specifier === undefined) continue;
      const target = specifier.startsWith(".")
        ? repoPath(root, join(root, dirname(file), specifier))
        : WORKSPACE_ENTRIES[specifier];
      if (target !== undefined) visit(target);
    }
  };
  for (const entry of SDK_ENTRIES) visit(entry);
  return [...seen].sort();
}
