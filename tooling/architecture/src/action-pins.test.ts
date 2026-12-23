import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const GITHUB = join(repo, ".github");

/** Every workflow and local action file under `.github`. */
function workflowFiles(): string[] {
  const files: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.ya?ml$/.test(entry.name)) files.push(path);
    }
  };
  walk(GITHUB);
  return files;
}

/** `uses:` references that are not a local action and not pinned to a full commit SHA. */
function unpinnedActions(text: string): string[] {
  return [...text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)]
    .map((match) => match[1] ?? "")
    .filter((ref) => !ref.startsWith("./") && !/@[0-9a-f]{40}$/.test(ref));
}

/**
 * Third-party actions run with the workflow's token, so a moved tag could run other code: every
 * `uses:` names a commit SHA (with the version in a comment), as the review of M6 asked (M6-7).
 */
describe("GitHub actions", () => {
  it("are pinned to a commit SHA in every workflow and local action", () => {
    const files = workflowFiles();
    expect(files.length).toBeGreaterThan(2);
    const unpinned = files.flatMap((file) =>
      unpinnedActions(readFileSync(file, "utf8")).map((ref) => `${file.slice(repo.length)}: ${ref}`),
    );
    expect(unpinned).toEqual([]);
  });

  it("finds a tag-pinned action and accepts a SHA-pinned or local one", () => {
    const text = [
      "      - uses: actions/checkout@v5",
      "      - uses: ./.github/actions/setup",
      "        uses: docker/login-action@8aa5831fb8d48d8f76594c7ddde61ae58019f550 # v4.8.0",
    ].join("\n");
    expect(unpinnedActions(text)).toEqual(["actions/checkout@v5"]);
  });
});
