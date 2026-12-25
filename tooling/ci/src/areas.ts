/**
 * Parts of the repository that some checks do not depend on. A path with "/" at its end is a folder, any other
 * one file. A file in no area counts for every check, so a new folder or file leads to a full run until somebody
 * finds out what it cannot change. Never add a path here without having looked at what reads it.
 */
export const AREAS = {
  /** Read by the unit tests alone, which always run. What ships (LICENSE, THIRD-PARTY-NOTICES.md) is not here. */
  docs: [
    ...["docs/", "AGENTS.md", "CHANGELOG.md", "CLA.md", "CLAUDE.md", "CONTRIBUTING.md", "README.md"],
    // Kept for reference or run by hand; format, lint and unused code of them are checked in every run.
    ...["deploy/", "spikes/", "tooling/preview/"],
  ],
  web: ["apps/web/", "packages/ui-kit/", "packages/web-core/"],
  browserTests: ["e2e/", "playwright.config.ts"],
  desktop: ["apps/desktop/", "e2e/electron/", "playwright.electron.config.ts", "tooling/desktop/"],
  conformance: ["tooling/conformance/"],
} as const satisfies Record<string, readonly string[]>;

export type Area = keyof typeof AREAS;

const holds = (place: string, path: string) =>
  place.endsWith("/") ? path.startsWith(place) : path === place;

/** Whether the file belongs to one of `areas`. */
export const isIn = (areas: readonly Area[], path: string): boolean =>
  areas.some((area) => AREAS[area].some((place) => holds(place, path)));
