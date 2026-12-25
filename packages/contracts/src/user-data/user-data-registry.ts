import { utf8Length } from "../utf8-length.ts";
import type { UserDataDefinition } from "./define-user-data.ts";

/** Finds a key's declaration in a list of them (the registry's `USER_DATA_DEFINITIONS`). */
export function findUserData(
  definitions: readonly UserDataDefinition[],
  key: string,
): UserDataDefinition | undefined {
  return definitions.find((definition) => definition.key === key);
}

/**
 * Checks a value against its declaration: the schema, then the size limit. Answers the parsed
 * value or the problems as text (for a `VALIDATION_ERROR`).
 */
export function checkUserDataValue(
  definition: UserDataDefinition,
  value: unknown,
  maxBytes: number,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly problem: string } {
  const parsed = definition.schema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join(".") || "(value)"}: ${issue.message}`,
    );
    return { ok: false, problem: issues.join("; ") };
  }
  const bytes = utf8Length(JSON.stringify(parsed.data) ?? "");
  return bytes > maxBytes
    ? { ok: false, problem: `the value is ${bytes} bytes, more than ${maxBytes}` }
    : { ok: true, value: parsed.data };
}
