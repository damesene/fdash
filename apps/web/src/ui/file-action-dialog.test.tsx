// @vitest-environment happy-dom
import type { VfsPathDto } from "@fdash/contracts";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DialogAction } from "../features/files/file-actions.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { FileActionDialog, type FileActionDialogProps } from "./file-action-dialog.tsx";

afterEach(cleanup);

const src: VfsPathDto = { rootId: "work", segments: ["src"] };
const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };
/** `bad<0xFF>.txt`, a name that is not UTF-8. */
const badPath: VfsPathDto = { rootId: "work", segments: ["src", { bytes: "YmFk/y50eHQ=" }] };
const copy: DialogAction = {
  kind: "transfer",
  mode: "copy",
  items: [{ path: { rootId: "work", segments: ["src", "a.txt"] }, displayName: "a.txt" }],
  targetDir: dst,
};

function show(props: Partial<FileActionDialogProps> & { readonly action: DialogAction }) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  renderWithApp(
    <FileActionDialog
      defaultPolicy="ask"
      busy={false}
      error={null}
      onConfirm={onConfirm}
      onClose={onClose}
      {...props}
    />,
  );
  return { onConfirm, onClose };
}

const dialogOf = (name: string) => screen.getByRole("dialog", { name });
const pressEscape = (dialog: HTMLElement) =>
  fireEvent.keyDown(dialog.ownerDocument.activeElement ?? dialog, { key: "Escape" });

describe("FileActionDialog", () => {
  it("renames a name that is not UTF-8 by its bytes, never by its display text (W-1)", () => {
    const { onConfirm } = show({
      action: { kind: "rename", item: { path: badPath, displayName: "bad\\xFF.txt" } },
    });
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(field).toHaveProperty("value", "bad%FF.txt");
    expect(field.getAttribute("aria-describedby")).not.toBeNull();
    const rename = screen.getByRole("button", { name: "Rename" });
    // Unchanged: nothing to rename.
    expect(rename).toHaveProperty("disabled", true);
    fireEvent.change(field, { target: { value: "bad%FF.log" } });
    fireEvent.click(rename);
    expect(onConfirm).toHaveBeenCalledWith({ name: { bytes: "YmFk/y5sb2c=" } });
  });

  it("renames a UTF-8 name as typed", () => {
    const { onConfirm } = show({
      action: {
        kind: "rename",
        item: { path: { ...src, segments: ["src", "a.txt"] }, displayName: "a.txt" },
      },
    });
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(field).toHaveProperty("value", "a.txt");
    fireEvent.change(field, { target: { value: "100%.txt" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(onConfirm).toHaveBeenCalledWith({ name: "100%.txt" });
  });

  it("starts at the user's default conflict policy and sends the target as edited (W-5, W-6)", () => {
    const { onConfirm } = show({ action: copy, defaultPolicy: "skip" });
    const policy = screen.getByRole("combobox", { name: "If a name exists" });
    expect(policy).toHaveProperty("value", "skip");
    const target = screen.getByRole("textbox", { name: "Target folder" });
    expect(target).toHaveProperty("value", "work:/dst");
    fireEvent.change(target, { target: { value: "work:/other" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(onConfirm).toHaveBeenCalledWith({ conflictPolicy: "skip", targetText: "work:/other" });
  });

  it("locks its fields while its request runs, but Cancel and Escape still close it (W-3, R-W1)", () => {
    const { onClose, onConfirm } = show({ action: copy, busy: true });
    expect(screen.getByRole("button", { name: "Copy" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("textbox", { name: "Target folder" })).toHaveProperty("readOnly", true);
    fireEvent.submit(screen.getByRole("button", { name: "Copy" }));
    expect(onConfirm).not.toHaveBeenCalled();
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveProperty("disabled", false);
    fireEvent.click(cancel);
    pressEscape(dialogOf("Copy"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("closes on Escape when idle", () => {
    const { onClose } = show({ action: copy });
    pressEscape(dialogOf("Copy"));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("says why a plan is not valid in the user's language, from the issue code (W-4)", () => {
    show({
      action: copy,
      error: {
        kind: "core",
        error: {
          kind: "api",
          code: "VALIDATION_ERROR",
          message: "The plan is not valid",
          details: { issues: [{ operationIndex: 0, code: "CYCLE", message: "server text" }] },
        },
      },
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "A folder cannot be copied or moved into itself or the folder it is in.",
    );
  });

  it("explains a target that is the items' own folder or not a folder", () => {
    show({ action: copy, error: { kind: "sameFolder" } });
    expect(screen.getByRole("alert").textContent).toMatch(/in this folder already/);
    cleanup();
    show({ action: copy, error: { kind: "targetNotFolder", path: "work:/a.txt" } });
    expect(screen.getByRole("alert").textContent).toBe("“work:/a.txt” is not a folder.");
  });

  it("asks whether a dropped selection is copied or moved, with the conflict policy (M4)", () => {
    const drop: DialogAction = { kind: "drop", items: copy.items, targetDir: dst, canMove: true };
    const { onConfirm } = show({ action: drop });
    const dialog = dialogOf("Copy or move");
    expect(dialog.textContent).toContain("work:/dst");
    fireEvent.click(screen.getByRole("button", { name: "Move here" }));
    expect(onConfirm).toHaveBeenLastCalledWith({ conflictPolicy: "ask", mode: "move" });
    fireEvent.click(screen.getByRole("button", { name: "Copy here" }));
    expect(onConfirm).toHaveBeenLastCalledWith({ conflictPolicy: "ask", mode: "copy" });
  });

  it("offers no move when the items cannot leave where they are", () => {
    show({ action: { kind: "drop", items: copy.items, targetDir: dst, canMove: false } });
    expect(screen.getByRole("button", { name: "Move here" })).toHaveProperty("disabled", true);
  });
});
