/**
 * Draft release notes from Conventional Commits (owner decision 2026-12-21, docs/releasing.md):
 * the commits since the previous tag of the same line grouped into features, fixes and the rest,
 * then the API version and the image names. The owner edits the draft before publishing it.
 */

export interface Commit {
  readonly hash: string;
  readonly subject: string;
  readonly body: string;
}

export interface ParsedCommit {
  readonly type: string | undefined;
  readonly scope: string | undefined;
  readonly breaking: boolean;
  readonly description: string;
  readonly hash: string;
}

type Group = "features" | "fixes" | "other";

const GROUP_TITLES: Readonly<Record<Group, string>> = {
  features: "Features",
  fixes: "Fixes",
  other: "Other changes",
};

/** GitHub refuses a release body over 125,000 characters; the notes stay below with a margin. */
export const MAX_NOTES_LENGTH = 120_000;

const HEADER = /^(?<type>[a-z]+)(?:\((?<scope>[^()]+)\))?(?<bang>!)?: (?<description>.+)$/;

export function parseCommit(commit: Commit): ParsedCommit {
  const match = HEADER.exec(commit.subject);
  const breakingFooter = /^BREAKING[ -]CHANGE: /m.test(commit.body);
  if (match?.groups === undefined)
    return {
      type: undefined,
      scope: undefined,
      breaking: breakingFooter,
      description: commit.subject,
      hash: commit.hash,
    };
  const { type, scope, bang, description } = match.groups;
  return {
    type,
    scope,
    breaking: bang !== undefined || breakingFooter,
    description: description ?? commit.subject,
    hash: commit.hash,
  };
}

function groupOf(commit: ParsedCommit): Group {
  if (commit.type === "feat") return "features";
  if (commit.type === "fix") return "fixes";
  return "other";
}

function line(commit: ParsedCommit): string {
  const scope = commit.scope === undefined ? "" : `**${commit.scope}:** `;
  const breaking = commit.breaking ? "**Breaking:** " : "";
  return `- ${breaking}${scope}${commit.description} (${commit.hash.slice(0, 7)})`;
}

export interface NotesInput {
  readonly title: string;
  /** The tag the notes start from; undefined for the first release of a line. */
  readonly previousTag: string | undefined;
  /** Newest first, as `git log` lists them. */
  readonly commits: readonly Commit[];
  readonly apiVersion: string;
  /** Image references this release publishes, `name:tag`. */
  readonly images: readonly string[];
  /** The core version a desktop release embeds (absent for a server release). */
  readonly coreVersion?: string;
}

function section(group: Group, commits: readonly ParsedCommit[]): string[] {
  if (commits.length === 0) return [];
  return [`## ${GROUP_TITLES[group]}`, "", ...commits.map(line), ""];
}

export function renderReleaseNotes(input: NotesInput): string {
  const parsed = input.commits.map(parseCommit);
  const byGroup = (group: Group) => parsed.filter((commit) => groupOf(commit) === group);
  const since =
    input.previousTag === undefined
      ? "First release of this line: every commit so far."
      : `Changes since ${input.previousTag}.`;
  const head = [
    `# ${input.title}`,
    "",
    `_Draft generated from the commit messages; edit before publishing._`,
    "",
    since,
    "",
  ];
  const tail = [
    "## Versions and images",
    "",
    ...(input.coreVersion === undefined ? [] : [`- Embedded core: ${input.coreVersion}`]),
    `- API version: ${input.apiVersion}`,
    ...input.images.map((image) => `- \`${image}\``),
    "",
  ];
  const features = section("features", byGroup("features"));
  const fixes = section("fixes", byGroup("fixes"));
  let other = section("other", byGroup("other"));
  const length = (parts: string[][]) => parts.flat().join("\n").length;
  if (length([head, features, fixes, other, tail]) > MAX_NOTES_LENGTH)
    other = [
      `## ${GROUP_TITLES.other}`,
      "",
      `${byGroup("other").length} more commits (too many to list here).`,
      "",
    ];
  return [head, features, fixes, other, tail].flat().join("\n");
}
