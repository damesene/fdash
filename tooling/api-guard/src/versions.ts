import type { ChangeKind } from "./shape.ts";

type Numbers = readonly [major: number, minor: number, patch: number];

function numbersOf(version: string): Numbers {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (match === null) throw new Error(`'${version}' is no version of an API, such as 1.2.3`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** The versions that are compatible with this one: `0.6` before 1.0, then `6` (ADR-0020). */
export function lineOf(version: string): string {
  const [major, minor] = numbersOf(version);
  return major === 0 ? `0.${minor}` : String(major);
}

/** The lowest version after `version` that may have the change: a new line only for a breaking one (ADR-0020, ADR-0015). */
export function raised(version: string, kind: ChangeKind): string {
  const [major, minor, patch] = numbersOf(version);
  if (major === 0) return kind === "breaking" ? `0.${minor + 1}.0` : `0.${minor}.${patch + 1}`;
  return kind === "breaking" ? `${major + 1}.0.0` : `${major}.${minor + 1}.0`;
}

/** Negative when `a` comes first. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [numbersOf(a), numbersOf(b)];
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}
