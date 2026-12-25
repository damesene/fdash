import { describe, expect, it } from "vitest";
import { apiRangeProblem } from "./api-range.ts";

describe("apiRangeProblem", () => {
  it.each([
    ["^0.6.2", "0.6.2"],
    ["~0.6.2", "0.6.2"],
    ["0.6.2", "0.6.2"],
    [">=0.6.2 <0.8.0", "0.6.2"],
    [">0.6.1", "0.6.2"],
    // Another line is the author's promise for JavaScript, not this SDK's.
    ["^0.5.0 || ^0.6.2", "0.6.2"],
    ["^0.6.0", "0.6.0"],
    ["^1.4.0", "1.4.0"],
    ["^0.0.3", "0.0.3"],
  ])("accepts %s for an SDK made for %s", (range, version) => {
    expect(apiRangeProblem(range, version)).toBeUndefined();
  });

  it.each([
    ["^0.6.0", "0.6.2"],
    ["^0.6.1 || ^0.6.2", "0.6.2"],
    [">=0.5.0 <0.7.0", "0.6.2"],
    ["<=0.6.2", "0.6.2"],
    ["*", "0.6.2"],
    ["^1.3.7", "1.4.0"],
  ])("refuses %s, which begins before %s", (range, version) => {
    expect(apiRangeProblem(range, version)).toContain(`includes versions before ${version}`);
  });

  it.each(["0.6.2-rc.1", "^0.6.2 || ^0.7.0-beta", ">=0.6.2 <0.7.0-0"])(
    "refuses the pre-release in %s",
    (range) => {
      expect(apiRangeProblem(range, "0.6.2")).toContain("the plugin API has released versions only");
    },
  );

  it.each([
    ["^0.5.0", "0.6.0"],
    ["^0.6.1", "0.6.0"],
    [">0.6.0", "0.6.0"],
    ["<0.6.0", "0.6.0"],
    ["^0.6.0 >=0.6.3", "0.6.0"],
    ["^0.0.2", "0.0.3"],
  ])("refuses %s, which leaves out %s", (range, version) => {
    expect(apiRangeProblem(range, version)).toContain(`leaves out ${version}`);
  });
});
