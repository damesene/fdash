import type { VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "../workspace/workspace-state.ts";
import { dragImageMode, dropAt, dropChoices, dropOutcome, type TouchDropPreference } from "./drop-outcome.ts";
import { type DropVerdict, uploadDropVerdict } from "./drop-verdict.ts";

const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };
const highlight = { kind: "panel", panel: 1 } as const;
const allowed = (mode: "copy" | "move", canMove: boolean): DropVerdict => ({
  allowed: true,
  targetDir: dst,
  mode,
  canMove,
  highlight,
});
const touch = (setting: TouchDropPreference["setting"], last: TouchDropPreference["last"] = "copy") => ({
  setting,
  last,
});

describe("a drop on a plugin's page", () => {
  const page = { kind: "page", tabId: "p1" } as const;
  const context = {
    workspace: createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] }),
    rowsOf: () => undefined,
    isWritable: () => false,
  };

  it("hands it the items, whatever the pointer, Shift or the folder they come from", () => {
    const items = { from: dst, paths: [dst] };
    for (const pointer of ["mouse", "touch"] as const)
      for (const shift of [false, true]) {
        const outcome = dropAt(context, page, items, { pointer, shift }, touch("move"));
        expect(outcome).toEqual({ kind: "hand", tabId: "p1", highlight: page });
        expect(dragImageMode(outcome)).toBe("hand");
      }
  });

  it("takes no files from the computer, which have no place in fdash", () => {
    expect(uploadDropVerdict(context, page)).toEqual({ allowed: false, reason: "noFolder" });
  });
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

  it("ignores the touch setting for the mouse", () => {
    expect(dropOutcome(allowed("copy", true), "mouse", touch("move"))).toMatchObject({ mode: "copy" });
  });

  it("asks about a finger's drop by default, offering a move only when the items may move", () => {
    expect(dropOutcome(allowed("copy", true), "touch")).toEqual({
      kind: "ask",
      targetDir: dst,
      canMove: true,
      preferred: "copy",
      highlight,
    });
    expect(dropOutcome(allowed("copy", false), "touch")).toMatchObject({ kind: "ask", canMove: false });
  });

  it("prefers the last choice, copy when a move is not offered", () => {
    expect(dropOutcome(allowed("copy", true), "touch", touch("ask", "move"))).toMatchObject({
      kind: "ask",
      preferred: "move",
    });
    expect(dropOutcome(allowed("copy", false), "touch", touch("ask", "move"))).toMatchObject({
      kind: "ask",
      preferred: "copy",
    });
  });

  it("copies or moves a finger's drop at once when the setting says always", () => {
    expect(dropOutcome(allowed("copy", true), "touch", touch("copy", "move"))).toEqual({
      kind: "transfer",
      targetDir: dst,
      mode: "copy",
      highlight,
    });
    expect(dropOutcome(allowed("copy", true), "touch", touch("move"))).toMatchObject({
      kind: "transfer",
      mode: "move",
    });
  });

  it("asks instead of moving where the items may not move, even with Always move", () => {
    expect(dropOutcome(allowed("copy", false), "touch", touch("move", "move"))).toMatchObject({
      kind: "ask",
      canMove: false,
      preferred: "copy",
    });
  });

  it("refuses what the verdict refuses, whatever the pointer and the setting", () => {
    const refused: DropVerdict = { allowed: false, reason: "readOnly" };
    expect(dropOutcome(refused, "mouse")).toEqual({ kind: "refused" });
    expect(dropOutcome(refused, "touch")).toEqual({ kind: "refused" });
    expect(dropOutcome(refused, "touch", touch("copy"))).toEqual({ kind: "refused" });
  });
});

describe("dragImageMode", () => {
  it("shows the transfer's mode, a plain document when the drop asks, and refused", () => {
    expect(dragImageMode(dropOutcome(allowed("move", true), "mouse"))).toBe("move");
    expect(dragImageMode(dropOutcome(allowed("copy", true), "touch"))).toBe("ask");
    expect(dragImageMode(dropOutcome(allowed("copy", true), "touch", touch("ask", "move")))).toBe("ask");
    expect(dragImageMode(dropOutcome(allowed("copy", true), "touch", touch("copy")))).toBe("copy");
    expect(dragImageMode(dropOutcome(allowed("copy", true), "touch", touch("move")))).toBe("move");
    expect(dragImageMode({ kind: "refused" })).toBe("refused");
  });
});

describe("dropChoices", () => {
  it("offers copy, move when the items may move, and cancel, the preferred one marked", () => {
    expect(dropChoices({ canMove: true, preferred: "move" })).toEqual([
      { mode: "copy", enabled: true, preferred: false },
      { mode: "move", enabled: true, preferred: true },
      { mode: "cancel", enabled: true, preferred: false },
    ]);
    expect(dropChoices({ canMove: false, preferred: "copy" })).toEqual([
      { mode: "copy", enabled: true, preferred: true },
      { mode: "move", enabled: false, preferred: false },
      { mode: "cancel", enabled: true, preferred: false },
    ]);
  });
});
