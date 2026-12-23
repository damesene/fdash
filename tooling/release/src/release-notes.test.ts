import { describe, expect, it } from "vitest";
import { MAX_NOTES_LENGTH, parseCommit, renderReleaseNotes } from "./release-notes.ts";

const HASH = "0123456789abcdef0123456789abcdef01234567";

function commit(subject: string, body = "") {
  return { hash: HASH, subject, body };
}

describe("release notes", () => {
  it("reads Conventional Commit headers", () => {
    expect(parseCommit(commit("feat(viewer): zoom with the wheel"))).toMatchObject({
      type: "feat",
      scope: "viewer",
      breaking: false,
      description: "zoom with the wheel",
    });
    expect(parseCommit(commit("fix!: refuse empty names"))).toMatchObject({ type: "fix", breaking: true });
    expect(parseCommit(commit("refactor: split", "BREAKING CHANGE: the API moved"))).toMatchObject({
      breaking: true,
    });
    expect(parseCommit(commit("Merge something odd"))).toMatchObject({
      type: undefined,
      description: "Merge something odd",
    });
  });

  it("groups features, fixes and the rest, then names the API version and the images", () => {
    const notes = renderReleaseNotes({
      title: "fdash 0.9.0",
      previousTag: "v0.8.0",
      commits: [
        commit("docs: releasing"),
        commit("fix(jobs): retry once"),
        commit("feat!: new layout"),
        commit("chore: bump"),
      ],
      apiVersion: "5.6.0",
      images: ["damson/fdash:0.9.0", "ghcr.io/fdash-app/fdash:0.9.0"],
    });
    expect(notes).toContain("# fdash 0.9.0");
    expect(notes).toContain("Changes since v0.8.0.");
    const features = notes.indexOf("## Features");
    const fixes = notes.indexOf("## Fixes");
    const other = notes.indexOf("## Other changes");
    expect(features).toBeGreaterThan(0);
    expect(fixes).toBeGreaterThan(features);
    expect(other).toBeGreaterThan(fixes);
    expect(notes).toContain("- **Breaking:** new layout (0123456)");
    expect(notes).toContain("- **jobs:** retry once (0123456)");
    expect(notes.slice(other)).toContain("- releasing (0123456)");
    expect(notes).toContain("- API version: 5.6.0");
    expect(notes).toContain("- `ghcr.io/fdash-app/fdash:0.9.0`");
  });

  it("leaves out empty groups and says when it is the first release", () => {
    const notes = renderReleaseNotes({
      title: "fdash 0.9.0",
      previousTag: undefined,
      commits: [commit("feat: first")],
      apiVersion: "5.6.0",
      images: [],
    });
    expect(notes).toContain("First release of this line");
    expect(notes).not.toContain("Embedded core");
    expect(notes).not.toContain("## Fixes");
    expect(notes).not.toContain("## Other changes");
  });

  it("stays within GitHub's release body limit by counting the other changes", () => {
    const commits = Array.from({ length: 3000 }, (_, index) =>
      commit(`chore: housekeeping step ${index} ${"x".repeat(40)}`),
    );
    const notes = renderReleaseNotes({
      title: "t",
      previousTag: undefined,
      commits,
      apiVersion: "1.0.0",
      images: [],
    });
    expect(notes.length).toBeLessThan(MAX_NOTES_LENGTH);
    expect(notes).toContain("3000 more commits");
  });

  it("names the embedded core of a desktop release", () => {
    const notes = renderReleaseNotes({
      title: "fdash desktop 0.1.0",
      previousTag: undefined,
      commits: [commit("feat(desktop): first")],
      apiVersion: "5.6.0",
      images: [],
      coreVersion: "0.9.0",
    });
    expect(notes).toContain("- Embedded core: 0.9.0\n- API version: 5.6.0");
  });
});
