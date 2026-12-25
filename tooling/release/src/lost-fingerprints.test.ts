import { describe, expect, it } from "vitest";
import { changedComponentProblems, lastReleases, lostFingerprintProblems } from "./lost-fingerprints.ts";

describe("fingerprints of earlier releases", () => {
  const first = "api/plugin/0.6/0.6.0.json";
  const second = "api/plugin/0.6/0.6.1.json";
  const problems = (now: Record<string, string | null>) =>
    lostFingerprintProblems("v0.9.0", { [first]: "v0.9.0", [second]: null }, now);

  it("are those of the newest final release of each line", () => {
    const tags = ["m5-done", "v0.9.0", "v0.10.0", "v0.11.0-rc.1", "desktop-v0.1.0"];
    expect(lastReleases(tags)).toEqual(["v0.10.0", "desktop-v0.1.0"]);
    expect(lastReleases([])).toEqual([]);
  });

  it("stay with their mark, or go with their whole folder", () => {
    // One that the release did not mark was free to go.
    expect(problems({ [first]: "v0.9.0" })).toEqual([]);
    expect(problems({ "api/plugin/0.7/0.7.0.json": null })).toEqual([]);
  });

  it("have the component that was built for them", () => {
    const built = "api/plugin/0.6/0.6.0.wasm";
    const changed = (
      now: Record<string, string>,
      marks: Record<string, string | null> = { [first]: "v0.9.0" },
    ) => changedComponentProblems("v0.9.0", { [built]: "a1" }, now, marks);
    expect(changed({ [built]: "a1", "api/plugin/0.6/0.6.1.wasm": "b2" })).toEqual([]);
    expect(changed({ [built]: "b2" })).toEqual([expect.stringContaining("is another build now: take the")]);
    expect(changed({})).toEqual([expect.stringContaining("is gone")]);
    // The whole line was dropped.
    expect(changed({}, { "api/plugin/0.7/0.7.0.json": null })).toEqual([]);
  });

  it("are missed when they were deleted or written again", () => {
    expect(problems({ [second]: null })).toEqual([expect.stringContaining("and now it is gone")]);
    expect(problems({ [first]: null })).toEqual([expect.stringContaining("it says that none has it")]);
    expect(problems({ [first]: "v0.9.1" })).toEqual([expect.stringContaining("it says v0.9.1: take the")]);
  });
});
