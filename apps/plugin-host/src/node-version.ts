/**
 * The oldest Node that plugins run on: 26.15.0 closed a way past the permission model (CVE-2026-123873). The
 * same as `engines.node` of the repository (`node-version.test.ts`).
 */
export const MINIMUM_NODE = "26.15.0";

/** Why plugins must not run on this Node, if so. Unlike a check of the core, it holds in whatever runs the host. */
export function nodeTooOld(version: string): string | undefined {
  const [major = 0, minor = 0, patch = 0] = version.split(".").map((part) => Number.parseInt(part, 10));
  const [leastMajor = 0, leastMinor = 0, leastPatch = 0] = MINIMUM_NODE.split(".").map(Number);
  const difference = major - leastMajor || minor - leastMinor || patch - leastPatch;
  return difference >= 0
    ? undefined
    : `Plugins need Node ${MINIMUM_NODE} or newer, because older ones do not hold them; this is ${version}`;
}
