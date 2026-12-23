import { parseArgs } from "node:util";
import { renderReleaseNotes } from "./release-notes.ts";
import { parseReleaseTag, previousTag, serverTagProblem } from "./release-tag.ts";
import { listCommits, listTags, readApiVersion, readPackageVersion } from "./repository.ts";

/**
 * Release tooling for `.github/workflows/release.yml` (docs/releasing.md). Plain Node with no
 * dependencies, so the workflow runs it without installing the workspace:
 *
 * - `check-tag <tag>`: fails unless `<tag>` is `v<version>` of the root `package.json`;
 * - `notes <tag> --image <name> ... [--to <revision>]`: prints the draft release notes for `<tag>`
 *   to stdout; `--to HEAD` previews them before the tag exists.
 */
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { image: { type: "string", multiple: true }, to: { type: "string" } },
});
const [command, tag] = positionals;

if (tag === undefined || (command !== "check-tag" && command !== "notes")) {
  console.error("Usage: cli.ts check-tag <tag> | notes <tag> [--image <name>]... [--to <revision>]");
  process.exit(2);
}

if (command === "check-tag") {
  const problem = serverTagProblem(tag, await readPackageVersion());
  if (problem !== undefined) {
    console.error(problem);
    process.exit(1);
  }
  console.log(`${tag} matches package.json`);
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
  });
  process.stdout.write(notes);
}
