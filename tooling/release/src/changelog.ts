import { compareVersions, parseVersion, type ReleaseLine, type Version } from "./release-tag.ts";

/**
 * The changelogs, one per release line (owner decision 2026-12-25, docs/releasing.md "Changelog"): written by hand for
 * users in the style of Keep a Changelog, with the section "Unreleased" first and then one per version. The release
 * notes are the section of the version.
 */
export const CHANGELOG_FILES: Readonly<Record<ReleaseLine, string>> = {
  server: "CHANGELOG.md",
  desktop: "apps/desktop/CHANGELOG.md",
};

const UNRELEASED = "Unreleased";

/** The groups of a section in their order. */
const GROUPS = ["Breaking changes", "Added", "Changed", "Fixed", "Removed"];

interface Section {
  /** "Unreleased", or "<version> - <date>". */
  readonly heading: string;
  readonly version: Version | undefined;
  /** The lines below the heading, without blank ones around them. */
  readonly body: string;
}

interface Changelog {
  /** The text before the first section. */
  readonly intro: string;
  readonly sections: readonly Section[];
}

const VERSION_HEADING = /^(\S+) - (\d{4}-\d{2}-\d{2})$/;

function isDate(text: string): boolean {
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

function versionOf(heading: string): Version | undefined {
  const [, version, date] = VERSION_HEADING.exec(heading) ?? [];
  return version === undefined || date === undefined || !isDate(date) ? undefined : parseVersion(version);
}

function parseChangelog(text: string): Changelog {
  const [intro = "", ...parts] = text.replaceAll("\r\n", "\n").split(/^## /m);
  const sections = parts.map((part) => {
    const [heading = "", ...lines] = part.split("\n");
    return { heading, version: versionOf(heading), body: lines.join("\n").trim() };
  });
  return { intro: intro.trim(), sections };
}

const hasEntries = (section: Section): boolean => /^- \S/m.test(section.body);

const groupsOf = (section: Section): readonly string[] =>
  [...section.body.matchAll(/^### (.*)$/gm)].map(([, group = ""]) => group);

function sectionProblems({ heading, body }: Section): string[] {
  const groups = body.split(/^### /m).slice(1);
  const known = groupsOf({ heading, version: undefined, body }).map((group) => GROUPS.indexOf(group));
  const inOrder = known.every((place, index) => place > (known[index - 1] ?? -1));
  return [
    ...(inOrder ? [] : [`"${heading}" may have only the groups ${GROUPS.join(", ")}, in this order`]),
    ...groups
      .filter((group) => !/^- \S/m.test(group))
      .map((group) => `"${heading}" has nothing under "${group.split("\n")[0] ?? ""}"`),
    // The release page shows the section without the repository around it.
    ...(/\]\((?!https?:)/.test(body) ? [`"${heading}" has a link that is not a full address`] : []),
  ];
}

/** What is wrong with the form of a changelog. */
export function changelogProblems(text: string): string[] {
  const { sections } = parseChangelog(text);
  const [first, ...released] = sections;
  const problems = first?.heading === UNRELEASED ? [] : [`The first section must be "${UNRELEASED}"`];
  for (const [index, { heading, version }] of released.entries()) {
    const newer = released[index - 1]?.version;
    if (version === undefined) problems.push(`"${heading}" is not "<version> - <year>-<month>-<day>"`);
    else if (newer !== undefined && compareVersions(newer, version) <= 0)
      problems.push(`${version.text} must stand above ${newer.text}, the newest version first`);
  }
  return [...problems, ...sections.flatMap(sectionProblems)];
}

function sectionOf(changelog: Changelog, version: Version): Section | undefined {
  return changelog.sections.find((section) => section.version?.text === version.text);
}

/** The text a version has in the changelog, for its release notes. */
export function versionSection(text: string, version: Version): string | undefined {
  return sectionOf(parseChangelog(text), version)?.body;
}

/** Why a version may not be released with this changelog; undefined when it may. */
export function releaseSectionProblem(file: string, text: string, version: Version): string | undefined {
  const [problem] = changelogProblems(text);
  if (problem !== undefined) return `${file}: ${problem}`;
  const changelog = parseChangelog(text);
  const section = sectionOf(changelog, version);
  if (section === undefined)
    return `${file} has no section for ${version.text}: run pnpm release:prepare for its tag and commit first`;
  if (!hasEntries(section)) return `${file} says nothing about ${version.text}`;
  if (changelog.sections.some((other) => other.heading === UNRELEASED && hasEntries(other)))
    return `${file} still has changes under "${UNRELEASED}": they ship with ${version.text}, so they belong into its section`;
  const more = groupsOf(section).filter((group) => group !== "Fixed");
  if (version.core[2] > 0 && more.length > 0)
    return `${version.text} raises only the patch, which is for fixes, but ${file} has "${more.join('", "')}" for it: raise the minor`;
  return undefined;
}

/**
 * The changelog with the section "Unreleased" turned into that of `version`. A version that has a section already
 * (prepared earlier and not released) only gets the new date.
 */
export function releaseChangelog(file: string, text: string, version: Version, date: string): string {
  const { intro, sections } = parseChangelog(text);
  const heading = `${version.text} - ${date}`;
  const empty: Section = { heading: UNRELEASED, version: undefined, body: "" };
  const [unreleased = empty, ...released] = sections;
  const next = released.some((section) => section.version?.text === version.text)
    ? sections.map((section) => (section.version?.text === version.text ? { ...section, heading } : section))
    : [empty, { heading, version, body: unreleased.body }, ...released];
  const parts = next.map((section) => [`## ${section.heading}`, section.body].filter((part) => part !== ""));
  const changed = `${[intro, ...parts.flat()].join("\n\n")}\n`;
  const problem = releaseSectionProblem(file, changed, version);
  if (problem !== undefined) throw new Error(problem);
  return changed;
}
