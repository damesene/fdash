import { describe, expect, it } from "vitest";
import { cn } from "./cn.ts";

describe("cn", () => {
  it("lets a later size override a theme size such as the row icon's", () => {
    expect(cn("size-row-icon shrink-0", "block size-[1lh]")).toBe("shrink-0 block size-[1lh]");
    expect(cn("h-strip", "h-pathbar")).toBe("h-pathbar");
  });

  it("tells the theme's text sizes from text colours", () => {
    expect(cn("text-meta text-muted-fg")).toBe("text-meta text-muted-fg");
    expect(cn("text-name", "text-meta")).toBe("text-meta");
  });
});
