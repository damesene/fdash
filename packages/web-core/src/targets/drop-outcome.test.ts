import type { VfsPathDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { dragImageMode, dropOutcome } from "./drop-outcome.ts";
import type { DropVerdict } from "./drop-verdict.ts";

const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };
const highlight = { kind: "panel", panel: 1 } as const;
const allowed = (mode: "copy" | "move", canMove: boolean): DropVerdict => ({
  allowed: true,
  targetDir: dst,
  mode,
  canMove,
  highlight,
});

describe("dropOutcome", () => {
  it("transfers a mouse drop at once, copy or move as the verdict says", () => {
    expect(dropOutcome(allowed("copy", true), "mouse")).toEqual({
      kind: "transfer",
      targetDir: dst,
      mode: "copy",
      highlight,
    });
    expect(dropOutcome(allowed("move", true), "mouse")).toMatchObject({ kind: "transfer", mode: "move" });
  });

  it("asks about a finger's drop, offering a move only when the items may move", () => {
    expect(dropOutcome(allowed("copy", true), "touch")).toEqual({
      kind: "ask",
      targetDir: dst,
      canMove: true,
      highlight,
    });
    expect(dropOutcome(allowed("copy", false), "touch")).toMatchObject({ kind: "ask", canMove: false });
  });

  it("refuses what the verdict refuses, whatever the pointer", () => {
    const refused: DropVerdict = { allowed: false, reason: "readOnly" };
    expect(dropOutcome(refused, "mouse")).toEqual({ kind: "refused" });
    expect(dropOutcome(refused, "touch")).toEqual({ kind: "refused" });
  });
});

describe("dragImageMode", () => {
  it("shows the transfer's mode, copy for a question, and refused", () => {
    expect(dragImageMode(dropOutcome(allowed("move", true), "mouse"))).toBe("move");
    expect(dragImageMode(dropOutcome(allowed("copy", true), "touch"))).toBe("copy");
    expect(dragImageMode({ kind: "refused" })).toBe("refused");
  });
});
