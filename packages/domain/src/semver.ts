/**
 * Semantic versions and the subset of npm version ranges plugin manifests use for `sdk` (brief 8.9):
 * comparators `^1.2.3`, `~1.2.3`, `1.2.3` (or `=1.2.3`), `>=`, `>`, `<=`, `<`, joined by spaces (all
 * must hold) and `||` (any set), and `*`. Pre-release versions compare below their release; unlike
 * npm, a range does not exclude pre-releases of other versions (the core implements release
 * versions only). Pure: used by the plugin manager at startup and when a package is staged.
 */

export interface SemanticVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  /** Dot-separated identifiers after `-`; empty for a release. */
  readonly prerelease: readonly string[];
}

const VERSION_PATTERN =
  /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const COMPARATOR_PATTERN = /^(\^|~|>=|<=|>|<|=)?(.+)$/;

type Operator = "^" | "~" | ">=" | "<=" | ">" | "<" | "=";

interface Comparator {
  readonly operator: Operator;
  readonly version: SemanticVersion;
}

/** A parsed range: any of the sets matches when all of its comparators hold. Empty set: `*`. */
type ParsedRange = readonly (readonly Comparator[])[];

export function parseVersion(text: string): SemanticVersion | undefined {
  const match = VERSION_PATTERN.exec(text);
  if (match === null) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split("."),
  };
}

/** Negative when `a` is older than `b`, zero when equal (build metadata ignored), positive when newer. */
export function compareVersions(a: SemanticVersion, b: SemanticVersion): number {
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return b.prerelease.length - a.prerelease.length;
  }
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index += 1) {
    const left = a.prerelease[index];
    const right = b.prerelease[index];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const order = compareIdentifiers(left, right);
    if (order !== 0) return order;
  }
  return 0;
}

function compareIdentifiers(left: string, right: string): number {
  const leftNumber = /^\d+$/.test(left);
  const rightNumber = /^\d+$/.test(right);
  if (leftNumber && rightNumber) return Number(left) - Number(right);
  if (leftNumber !== rightNumber) return leftNumber ? -1 : 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

function parseRange(text: string): ParsedRange | undefined {
  const sets: Comparator[][] = [];
  for (const part of text.split("||")) {
    const tokens = part.trim().split(/\s+/);
    if (tokens.length === 1 && tokens[0] === "*") {
      sets.push([]);
      continue;
    }
    const set: Comparator[] = [];
    for (const token of tokens) {
      const match = COMPARATOR_PATTERN.exec(token);
      const version = match?.[2] === undefined ? undefined : parseVersion(match[2]);
      if (match === null || version === undefined) return undefined;
      set.push({ operator: (match[1] ?? "=") as Operator, version });
    }
    sets.push(set);
  }
  return sets;
}

/** Whether `text` is a range of the supported grammar. */
export function isValidRange(text: string): boolean {
  return parseRange(text) !== undefined;
}

/** Whether `version` satisfies `range`; false when either does not parse. */
export function satisfiesRange(version: string, range: string): boolean {
  const parsedVersion = parseVersion(version);
  const parsedRange = parseRange(range);
  if (parsedVersion === undefined || parsedRange === undefined) return false;
  return parsedRange.some((set) => set.every((comparator) => holds(parsedVersion, comparator)));
}

function holds(version: SemanticVersion, { operator, version: bound }: Comparator): boolean {
  const order = compareVersions(version, bound);
  switch (operator) {
    case "=":
      return order === 0;
    case ">":
      return order > 0;
    case ">=":
      return order >= 0;
    case "<":
      return order < 0;
    case "<=":
      return order <= 0;
    case "~":
      return order >= 0 && compareVersions(version, release(bound.major, bound.minor + 1, 0)) < 0;
    case "^":
      return order >= 0 && compareVersions(version, caretCeiling(bound)) < 0;
  }
}

/** `^1.2.3` stops before 2.0.0, `^0.2.3` before 0.3.0, `^0.0.3` before 0.0.4 (npm semantics). */
function caretCeiling(bound: SemanticVersion): SemanticVersion {
  if (bound.major > 0) return release(bound.major + 1, 0, 0);
  if (bound.minor > 0) return release(0, bound.minor + 1, 0);
  return release(0, 0, bound.patch + 1);
}

function release(major: number, minor: number, patch: number): SemanticVersion {
  // The lowest pre-release, so `<` excludes the pre-releases of the next version as npm does.
  return { major, minor, patch, prerelease: ["0"] };
}
