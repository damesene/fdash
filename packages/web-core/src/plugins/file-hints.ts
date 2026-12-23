import type { Row } from "../listing/listing-view.ts";
import type { ProbedFile } from "./content-types.ts";
import { matchedExtension } from "./file-match.ts";
import type { FileTypeTable, ProbedType } from "./file-types.ts";

/**
 * Whether a file's type waits for the content probe in the list (ADR-0034 amendment): it has no
 * extension and some type declares content rules, or its extension is claimed by several types of
 * which one declares them (`.ts`: video or TypeScript). Other rows keep their type by extension at
 * once; opening a file and Info probe every file (`ProbeLook` `open`).
 */
export function needsProbe(name: string, table: FileTypeTable): boolean {
  const withRules = table.types.filter((type) => (type.content?.length ?? 0) > 0);
  if (withRules.length === 0) return false;
  const claiming = table.types.filter((type) => matchedExtension(name, type.extensions) !== undefined);
  if (claiming.length === 0) return lacksExtension(name);
  return (
    new Set(claiming.map((type) => type.id)).size > 1 && claiming.some((type) => withRules.includes(type))
  );
}

/** Whether any enabled plugin declares content rules (else probing a file can tell nothing). */
export function hasContentRules(table: FileTypeTable): boolean {
  return table.types.some((type) => (type.content?.length ?? 0) > 0);
}

/** No dot after the first character: `README`, `.bashrc`, `Makefile`. */
function lacksExtension(name: string): boolean {
  return name.lastIndexOf(".") <= 0;
}

/** The files among rows whose type waits for the probe (files only: not `..`, roots or folders). */
export function probedFiles(rows: readonly Row[], table: FileTypeTable): readonly ProbedFile[] {
  return rows.flatMap((row) =>
    row.kind === "file" && needsProbe(row.displayName, table)
      ? [{ path: row.path, size: row.size, mtimeMs: row.mtimeMs }]
      : [],
  );
}

/**
 * What the probe says of a row's type: absent when the row is not probed, pending until the
 * answer, then the type id or `null` (the extension decides).
 */
export function probedType(asked: boolean, answer: string | null | undefined): ProbedType | undefined {
  if (!asked) return undefined;
  if (answer === undefined) return { state: "pending" };
  return { state: "known", id: answer };
}
