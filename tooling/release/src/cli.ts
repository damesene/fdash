import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { changedComponentProblems, lastReleases, lostFingerprintProblems } from "./lost-fingerprints.ts";
import { renderReleaseNotes } from "./release-notes.ts";
import {
  parseReleaseTag,
  previousTag,
  releaseTagProblem,
  unmarkedApiProblem,
  VERSION_FILES,
} from "./release-tag.ts";
import {
  listCommits,
  listEarlierTags,
  listTags,
  readApiVersion,
  readFingerprintMarks,
  readFingerprintRelease,
  readKeptComponents,
  readPackageVersion,
  readPluginApiVersion,
} from "./repository.ts";
import { entryProblems, executableProblems, megabytes, shapeProblems, stagedShape } from "./staged-shape.ts";
import { stagedTreeProblems } from "./staged-tree.ts";

/** What the last releases marked as released or kept and is not there any more. */
async function lostFingerprints(tag: string): Promise<string | undefined> {
  const releases = lastReleases((await listEarlierTags()).filter((earlier) => earlier !== tag));
  const now = await readFingerprintMarks("HEAD");
  const kept = await readKeptComponents("HEAD");
  const problems: string[] = [];
  for (const release of releases)
    problems.push(
      ...lostFingerprintProblems(release, await readFingerprintMarks(release), now),
      ...changedComponentProblems(release, await readKeptComponents(release), kept, now),
    );
  return problems.length === 0 ? undefined : problems.join("\n");
}

/**
 * Release tooling for `.github/workflows/release.yml` (docs/releasing.md). Plain Node with no
 * dependencies, so the workflow runs it without installing the workspace:
 *
 * - `check-tag <tag>`: fails unless `<tag>` is `v<version>` of the root `package.json` or
 *   `desktop-v<version>` of `apps/desktop/package.json`, the versions of both APIs are marked as released, and the
 *   fingerprints that the last releases marked and the components they kept are still there and the same (as far as the clone has their tags);
 * - `notes <tag> --image <name> ... [--to <revision>]`: prints the draft release notes for `<tag>`
 *   to stdout; `--to HEAD` previews them before the tag exists;
 * - `check-stage <folder> --core-version <version>`: fails unless a staged runtime tree holds the
 *   licence texts, a web bundle built as `<version>` (`staged-tree.ts`), the core's executable and the
 *   plugin host, but nothing of the Node core, in a few hundred plain files without links or `node_modules`
 *   (`staged-shape.ts`).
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

if (tag === undefined || (command !== "check-tag" && command !== "notes" && command !== "check-stage")) {
  console.error(
    "Usage: cli.ts check-tag <tag> | notes <tag> [--image <name>]... [--to <revision>] | check-stage <folder> --core-version <version>",
  );
  process.exit(2);
}

if (command === "check-stage") {
  const coreVersion = values["core-version"];
  if (coreVersion === undefined) {
    console.error("check-stage needs --core-version <version>");
    process.exit(2);
  }
  const read = (path: string) => readFile(join(tag, path), "utf8").catch(() => undefined);
  const shape = await stagedShape(tag);
  const problems = [
    ...(await stagedTreeProblems(read, coreVersion)),
    ...(await entryProblems(tag, process.platform)),
    ...(await executableProblems(tag, process.platform)),
    ...shapeProblems(shape),
  ];
  if (problems.length > 0) {
    console.error(`${tag} may not ship:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    process.exit(1);
  }
  console.log(
    `${tag} may ship: ${String(shape.files)} files, ${megabytes(shape.bytes)}, every licence text, web bundle built as ${coreVersion}`,
  );
} else if (command === "check-tag") {
  const problem =
    releaseTagProblem(tag, {
      server: await readPackageVersion(VERSION_FILES.server),
      desktop: await readPackageVersion(VERSION_FILES.desktop),
    }) ??
    unmarkedApiProblem(tag, {
      "plugin API": await readFingerprintRelease("plugin", await readPluginApiVersion()),
      "HTTP API": await readFingerprintRelease("http", await readApiVersion()),
    }) ??
    (await lostFingerprints(tag));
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
