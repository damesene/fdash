import { PLUGIN_API_VERSION } from "../version.ts";

type Version = readonly [major: number, minor: number, patch: number];

/**
 * What is wrong with a manifest's `api` range (of the grammar the manifest schema accepts) for a plugin built with
 * this SDK, or `undefined`. fdash refuses the plugin on a version older than the one its SDK is made for, so within that
 * line the range must begin there. The API has released versions only, so a range with
 * a pre-release is refused: fdash would not match it as its author expects.
 */
export function apiRangeProblem(range: string, apiVersion: string = PLUGIN_API_VERSION): string | undefined {
  const preRelease = /[\d.]+-[0-9A-Za-z.-]+/.exec(range)?.[0];
  if (preRelease !== undefined)
    return `api: the range '${range}' names the pre-release ${preRelease}; the plugin API has released versions only`;
  const built = versionOf(apiVersion);
  const sets = range.split("||").map((set) => boundsOf(set.trim().split(/ +/)));
  const includes = (from: Version, before: Version) =>
    sets.some((set) => compare(highest(set.from, from), lowest(set.before, before)) < 0);
  if (!includes(built, nextPatch(built)))
    return `api: the range '${range}' leaves out ${apiVersion}, the plugin API version of the SDK`;
  if (includes(lineOf(built), built))
    return `api: the range '${range}' includes versions before ${apiVersion}, the plugin API version of the SDK; begin it there (^${apiVersion})`;
  return undefined;
}

/** All versions a list of comparators allows: from the first, before the second. */
function boundsOf(comparators: readonly string[]): { readonly from: Version; readonly before: Version } {
  let from: Version = [0, 0, 0];
  let before: Version = [Number.POSITIVE_INFINITY, 0, 0];
  for (const comparator of comparators) {
    if (comparator === "*") continue;
    const operator = /^[^\d]*/.exec(comparator)?.[0] ?? "";
    const version = versionOf(comparator.slice(operator.length));
    if (operator !== "<" && operator !== "<=")
      from = highest(from, operator === ">" ? nextPatch(version) : version);
    if (operator !== ">" && operator !== ">=") before = lowest(before, endOf(operator, version));
  }
  return { from, before };
}

/** The first version after those the comparator allows. */
function endOf(operator: string, version: Version): Version {
  const [major, minor] = version;
  if (operator === "<") return version;
  if (operator === "~") return [major, minor + 1, 0];
  if (operator !== "^") return nextPatch(version);
  if (major > 0) return [major + 1, 0, 0];
  return minor > 0 ? [0, minor + 1, 0] : nextPatch(version);
}

/** The first version of the line of `version`, which `^` never leaves. */
function lineOf(version: Version): Version {
  const [major, minor] = version;
  if (major > 0) return [major, 0, 0];
  return minor > 0 ? [0, minor, 0] : version;
}

function versionOf(text: string): Version {
  const [major = 0, minor = 0, patch = 0] = text.split(".").map(Number);
  return [major, minor, patch];
}

const nextPatch = ([major, minor, patch]: Version): Version => [major, minor, patch + 1];
const compare = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const highest = (a: Version, b: Version) => (compare(a, b) >= 0 ? a : b);
const lowest = (a: Version, b: Version) => (compare(a, b) <= 0 ? a : b);
