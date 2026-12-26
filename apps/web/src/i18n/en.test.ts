import { ERROR_CODES } from "@fdash-app/contracts";
import type { ErrorReason } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { EN } from "./en.ts";

/** Every reason `errorReason` can give; keys are built at run time (`errors.${reason}`). */
const REASONS: readonly ErrorReason[] = [
  ...ERROR_CODES,
  "rootMissing",
  "otherDisk",
  "startedOtherwise",
  "restartFirst",
  "network",
  "protocol",
];

describe("English strings", () => {
  it("say every error reason in words, and only those (R-W5)", () => {
    const errors: Readonly<Record<string, string>> = EN.errors;
    for (const reason of REASONS) {
      expect(errors[reason], `errors.${reason}`).toEqual(expect.stringMatching(/\S/));
    }
    expect(Object.keys(errors).sort()).toEqual([...REASONS].sort());
  });
});
