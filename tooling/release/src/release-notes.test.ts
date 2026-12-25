import { describe, expect, it } from "vitest";
import { renderReleaseNotes } from "./release-notes.ts";

describe("release notes", () => {
  it("are the changes of the version, then the API version and the images", () => {
    expect(
      renderReleaseNotes({
        title: "fdash 0.9.1",
        changes: "### Fixed\n\n- One.\n- Two.",
        apiVersion: "6.1.0",
        images: ["damson/fdash:0.9.1", "ghcr.io/fdash-app/fdash:0.9.1"],
      }),
    ).toBe(`# fdash 0.9.1

## Fixed

- One.
- Two.

## Versions and images

- API version: 6.1.0
- \`damson/fdash:0.9.1\`
- \`ghcr.io/fdash-app/fdash:0.9.1\`
`);
  });

  it("join wrapped lines, which GitHub would break on the page of a release", () => {
    const changes = "Text over\ntwo lines.\n\n### Added\n\n- One\n  and more\n  of it.\n- Two.\n\nThe end.";
    const notes = renderReleaseNotes({ title: "t", changes, apiVersion: "1.0.0", images: [] });
    expect(notes).toContain(
      "# t\n\nText over two lines.\n\n## Added\n\n- One and more of it.\n- Two.\n\nThe end.\n",
    );
  });

  it("name the embedded core of a desktop release", () => {
    const notes = renderReleaseNotes({
      title: "fdash desktop 0.1.0",
      changes: "- One.",
      apiVersion: "5.6.0",
      images: [],
      coreVersion: "0.9.0",
    });
    expect(notes).toContain("- Embedded core: 0.9.0\n- API version: 5.6.0");
  });
});
