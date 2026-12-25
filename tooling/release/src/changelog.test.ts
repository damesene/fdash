import { describe, expect, it } from "vitest";
import {
  CHANGELOG_FILES,
  changelogProblems,
  releaseChangelog,
  releaseSectionProblem,
  versionSection,
} from "./changelog.ts";
import { parseVersion, VERSION_FILES } from "./release-tag.ts";
import { readPackageVersion, readRepositoryFile } from "./repository.ts";

const FILE = "CHANGELOG.md";

function version(text: string) {
  const parsed = parseVersion(text);
  if (parsed === undefined) throw new Error(`not a version: ${text}`);
  return parsed;
}

const RELEASED = "## 0.9.0 - 2026-12-25\n\nThe first release.\n\n### Added\n\n- Panels.\n";
const changelog = (unreleased: string, released = RELEASED) =>
  `# Changelog\n\nAbout it.\n\n## Unreleased\n${unreleased === "" ? "" : `\n${unreleased}\n`}\n${released}`;
const problem = (text: string, wanted: string) => releaseSectionProblem(FILE, text, version(wanted));

describe("the changelogs of the repository", () => {
  it.each(["server", "desktop"] as const)(
    "%s: is well formed and has the version of its line",
    async (line) => {
      const text = await readRepositoryFile(CHANGELOG_FILES[line]);
      expect(changelogProblems(text)).toEqual([]);
      expect(versionSection(text, version(await readPackageVersion(VERSION_FILES[line])))).toMatch(/^- \S/m);
    },
  );
});

describe("the form of a changelog", () => {
  it("has Unreleased first, then the versions with their dates, the newest first", () => {
    expect(changelogProblems(changelog(""))).toEqual([]);
    expect(changelogProblems(`# Changelog\n\n${RELEASED}`)).toEqual([
      'The first section must be "Unreleased"',
    ]);
    for (const heading of ["0.9.0", "0.9 - 2026-12-25", "0.9.0 - 2026-02-30", "0.9.0 (2026-12-25)"])
      expect(changelogProblems(changelog("", `## ${heading}\n\n- One.\n`))).toEqual([
        `"${heading}" is not "<version> - <year>-<month>-<day>"`,
      ]);
    const older = `${RELEASED}\n## 0.10.0 - 2027-01-10\n\n- One.\n`;
    expect(changelogProblems(changelog("", older))).toEqual([
      "0.10.0 must stand above 0.9.0, the newest version first",
    ]);
  });

  it("has the known groups in their order, none of them empty, breaking changes first", () => {
    const groups = (...names: string[]) => names.map((name) => `### ${name}\n\n- One.`).join("\n\n");
    const every = groups("Breaking changes", "Added", "Changed", "Fixed", "Removed");
    expect(changelogProblems(changelog(every))).toEqual([]);
    for (const wrong of [groups("Added", "Breaking changes"), groups("Added", "Added"), groups("News")])
      expect(changelogProblems(changelog(wrong))).toEqual([
        '"Unreleased" may have only the groups Breaking changes, Added, Changed, Fixed, Removed, in this order',
      ]);
    expect(changelogProblems(changelog("### Added\n\n### Fixed\n\n- One."))).toEqual([
      '"Unreleased" has nothing under "Added"',
    ]);
  });

  it("has only links that work in the release notes too", () => {
    expect(changelogProblems(changelog("- [Here](https://example.com)."))).toEqual([]);
    expect(changelogProblems(changelog("- [Here](docs/a.md)."))).toEqual([
      '"Unreleased" has a link that is not a full address',
    ]);
  });
});

describe("a release", () => {
  it("needs a section of its version that says something", () => {
    expect(problem(changelog(""), "0.9.0")).toBeUndefined();
    expect(problem(changelog("### Fixed\n\n- One."), "0.9.1")).toContain("has no section for 0.9.1");
    const empty = "## 0.9.0 - 2026-12-25\n\nThe first release.\n";
    expect(problem(changelog("", empty), "0.9.0")).toContain("says nothing about 0.9.0");
    expect(problem("# Changelog\n", "0.9.0")).toContain('must be "Unreleased"');
  });

  it("leaves no change under Unreleased, as it would ship without a word", () => {
    expect(problem(changelog("### Fixed\n\n- One."), "0.9.0")).toContain(
      'still has changes under "Unreleased"',
    );
  });

  it("raises only the patch for fixes and at least the minor for anything else", () => {
    const at = (wanted: string, group: string) =>
      problem(changelog("", `## ${wanted} - 2027-01-10\n\n### ${group}\n\n- One.\n\n${RELEASED}`), wanted);
    expect(at("0.9.1", "Fixed")).toBeUndefined();
    expect(at("0.10.0", "Breaking changes")).toBeUndefined();
    for (const group of ["Breaking changes", "Added", "Changed", "Removed"])
      expect(at("0.9.1", group)).toContain(`has "${group}" for it: raise the minor`);
  });
});

describe("preparing a release", () => {
  const prepare = (text: string, wanted: string) =>
    releaseChangelog(FILE, text, version(wanted), "2027-01-10");

  it("turns Unreleased into the version with its date and leaves an empty Unreleased above", () => {
    const text = changelog("### Fixed\n\n- One\n  and more.");
    const changed = prepare(text, "0.9.1");
    expect(changed).toBe(
      changelog("", `## 0.9.1 - 2027-01-10\n\n### Fixed\n\n- One\n  and more.\n\n${RELEASED}`),
    );
    expect(changelogProblems(changed)).toEqual([]);
    expect(versionSection(changed, version("0.9.1"))).toBe("### Fixed\n\n- One\n  and more.");
  });

  it("gives a version that was prepared before the new date and changes nothing else", () => {
    expect(prepare(changelog(""), "0.9.0")).toBe(changelog("").replace("2026-12-25", "2027-01-10"));
  });

  it("refuses what the tag would be refused for", () => {
    expect(() => prepare(changelog(""), "0.9.1")).toThrow("says nothing about 0.9.1");
    expect(() => prepare(changelog("### Added\n\n- One."), "0.9.1")).toThrow("raise the minor");
    expect(() => prepare(changelog("### Fixed\n\n- One."), "0.8.1")).toThrow("newest version first");
    expect(() => prepare(changelog("### Fixed\n\n- One."), "0.9.0")).toThrow("belong into its section");
  });
});
