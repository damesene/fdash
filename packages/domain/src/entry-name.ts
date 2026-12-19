import type { Brand } from "./brand.ts";
import { type DomainError, domainError } from "./errors.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * A single path segment (file or directory name).
 *
 * Validation is deliberately generic: platform-specific rules (Windows reserved names, trailing dots,
 * length limits, case-insensitive collisions) are checked by the VFS adapter from the root's
 * capabilities. Names are never Unicode-normalised and are compared exactly.
 */
export type EntryName = Brand<string, "EntryName">;

export function parseEntryName(value: string): Result<EntryName, DomainError> {
  const reason = invalidNameReason(value);
  return reason === undefined
    ? ok(value as EntryName)
    : err(domainError("INVALID_NAME", reason, { name: value }));
}

function invalidNameReason(value: string): string | undefined {
  if (value.length === 0) {
    return "Name must not be empty";
  }
  if (value === "." || value === "..") {
    return "Name must not be '.' or '..'";
  }
  if (value.includes("/")) {
    return "Name must not contain '/'";
  }
  if (value.includes("\u0000")) {
    return "Name must not contain NUL";
  }
  if (!value.isWellFormed()) {
    return "Name must be well-formed Unicode";
  }
  return undefined;
}

/** Hidden means "name starts with a dot" in v1. */
export function isHiddenName(name: EntryName): boolean {
  return name.startsWith(".");
}

/** Splits `movie.final.mkv` into `movie.final` and `.mkv`. Dotfiles have no extension. */
export function splitExtension(name: EntryName): { readonly stem: string; readonly ext: string } {
  const index = name.lastIndexOf(".");
  if (index <= 0) {
    return { stem: name, ext: "" };
  }
  return { stem: name.slice(0, index), ext: name.slice(index) };
}
