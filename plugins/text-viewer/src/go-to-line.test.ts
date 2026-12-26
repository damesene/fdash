import { expect, it } from "vitest";
import { typedLine } from "./go-to-line.ts";
import { progressText } from "./scan-text.ts";

it("takes a number as people write it", () => {
  expect(typedLine(" 1 234 567 ")).toBe(1_234_567);
  expect(typedLine("1,234")).toBe(1234);
  expect(typedLine("0")).toBe(1);
  for (const typed of ["", "abc", "-5", "12a", "1".repeat(16)]) expect(typedLine(typed)).toBeUndefined();
});

it("says how far a scan is", () => {
  expect(progressText("Searching", "waiting")).toBe("Searching…");
  expect(progressText("Searching", { read: 349, of: 1000 })).toBe("Searching, 34 %");
});
