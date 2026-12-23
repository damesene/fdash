import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { danglingLinks, removeDanglingLinks } from "./dangling-links.ts";
import { renderReleaseNotes } from "./release-notes.ts";
import { parseReleaseTag, previousTag, releaseTagProblem, VERSION_FILES } from "./release-tag.ts";
import { listCommits, listTags, readApiVersion, readPackageVersion } from "./repository.ts";
import { stagedTreeProblems } from "./staged-tree.ts";

/**
 * Release tooling for `.github/workflows/release.yml` (docs/releasing.md). Plain Node with no
 * dependencies, so the workflow runs it without installing the workspace:
 *
 * - `check-tag <tag>`: fails unless `<tag>` is `v<version>` of the root `package.json` or
 *   `desktop-v<version>` of `apps/desktop/package.json`;
 * - `notes <tag> --image <name> ... [--to <revision>]`: prints the draft release notes for `<tag>`
 *   to stdout; `--to HEAD` previews them before the tag exists;
 * - `check-stage <folder> --core-version <version>`: fails unless a staged runtime tree holds the
 *   licence texts, a web bundle built as `<version>` (`staged-tree.ts`) and no dangling link;
 * - `prune-links <folder>`: removes the symbolic links under a staged runtime that point nowhere
 *   (pnpm's hoisted links to workspace packages the production install left out), which
 *   electron-builder on Windows cannot package.
 */
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    image: { type: "string", multiple: true },
    to: { type: "string" },
    "core-version": { type: "string" },
  },
});
const [command, tag] = positionals;

if (
  tag === undefined ||
  (command !== "check-tag" && command !== "notes" && command !== "check-stage" && command !== "prune-links")
) {
  console.error(
    "Usage: cli.ts check-tag <tag> | notes <tag> [--image <name>]... [--to <revision>] | check-stage <folder> --core-version <version> | prune-links <folder>",
  );
  process.exit(2);
}

if (command === "prune-links") {
  const removed = await removeDanglingLinks(tag);
  console.log(`Removed ${String(removed.length)} dangling links under ${tag}`);
} else if (command === "check-stage") {
  const coreVersion = values["core-version"];
  if (coreVersion === undefined) {
    console.error("check-stage needs --core-version <version>");
    process.exit(2);
  }
  const read = (path: string) => readFile(join(tag, path), "utf8").catch(() => undefined);
  const dangling = (await danglingLinks(tag)).map((path) => `${path} is a link that points nowhere`);
  const problems = [...(await stagedTreeProblems(read, coreVersion)), ...dangling];
  if (problems.length > 0) {
    console.error(`${tag} may not ship:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`${tag} has every licence text and a web bundle built as ${coreVersion}`);
} else if (command === "check-tag") {
  const problem = releaseTagProblem(tag, {
    server: await readPackageVersion(VERSION_FILES.server),
    desktop: await readPackageVersion(VERSION_FILES.desktop),
  });
  if (problem !== undefined) {
    console.error(problem);
    process.exit(1);
  }
  console.log(`${tag} matches its version`);
} else {
  const current = parseReleaseTag(tag);
  if (current === undefined) {
    console.error(`${tag} is not a release tag (v<semver> or desktop-v<semver>)`);
    process.exit(1);
  }
  const previous = previousTag(current, await listTags());
  const product = current.line === "server" ? "fdash" : "fdash desktop";
  const notes = renderReleaseNotes({
    title: `${product} ${current.version.text}`,
    previousTag: previous?.tag,
    commits: await listCommits(previous?.tag, values.to ?? tag),
    apiVersion: await readApiVersion(),
    images: (values.image ?? []).map((image) => `${image}:${current.version.text}`),
    ...(current.line === "desktop" ? { coreVersion: await readPackageVersion(VERSION_FILES.server) } : {}),
  });
  process.stdout.write(notes);
}
