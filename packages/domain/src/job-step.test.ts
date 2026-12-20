import { describe, expect, it } from "vitest";
import { entryNameFromBytes, parseEntryName } from "./entry-name.ts";
import { stepRef } from "./job-step.ts";
import { unwrap } from "./result.ts";

describe("stepRef", () => {
  it("is well-formed and unambiguous for any name", () => {
    const slash = unwrap(parseEntryName("b/c"));
    const bytes = unwrap(entryNameFromBytes(Uint8Array.from([0x61, 0xff])));
    const ref = stepRef(0, [bytes, slash]);
    expect(ref).toBe("0:a%FF/b%2Fc");
    expect(ref.isWellFormed()).toBe(true);
    expect(stepRef(0, [unwrap(parseEntryName("b")), unwrap(parseEntryName("c"))])).not.toBe(
      stepRef(0, [slash]),
    );
  });
});
