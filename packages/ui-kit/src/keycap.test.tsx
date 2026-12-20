// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Dialog } from "./dialog.tsx";
import { KeyRecorder, type RecordedKey } from "./key-recorder.tsx";
import { Keycap } from "./keycap.tsx";
import { UiRoot } from "./ui-root.tsx";

// Component tests find elements by role and accessible name only (docs/testing.md).

afterEach(cleanup);

describe("Keycap", () => {
  it("shows the chord and offers removing it when asked", () => {
    const removed: string[] = [];
    const { rerender } = render(
      <ul aria-label="Keys">
        <li>
          <Keycap chord="Ctrl+Shift+C" />
        </li>
      </ul>,
    );
    expect(screen.getByRole("listitem").textContent).toBe("Ctrl+Shift+C");
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<Keycap chord="F5" remove={{ label: "Remove F5", onRemove: () => removed.push("F5") }} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove F5" }));
    expect(removed).toEqual(["F5"]);
  });
});

function Recorder({ keys, closed }: { readonly keys: RecordedKey[]; readonly closed: string[] }) {
  const [recording, setRecording] = useState(false);
  return (
    <UiRoot input="fine" theme="system">
      <Dialog title="Shortcuts" onClose={() => closed.push("dialog")}>
        <KeyRecorder
          label="Add shortcut"
          recordingLabel="Press keys…"
          recording={recording}
          onStart={() => setRecording(true)}
          onCancel={() => setRecording(false)}
          onKey={(key) => {
            keys.push(key);
            if (key.code !== "ShiftLeft") setRecording(false);
          }}
        />
      </Dialog>
    </UiRoot>
  );
}

describe("KeyRecorder", () => {
  it("takes every key while waiting, Escape included, before the dialog and the page see it", () => {
    const keys: RecordedKey[] = [];
    const closed: string[] = [];
    const page: string[] = [];
    const listener = (event: KeyboardEvent) => page.push(event.code);
    render(<Recorder keys={keys} closed={closed} />);
    const view = screen.getByRole("button", { name: "Add shortcut" }).ownerDocument.defaultView;
    view?.addEventListener("keydown", listener);
    fireEvent.click(screen.getByRole("button", { name: "Add shortcut" }));
    const waiting = screen.getByRole("button", { name: "Press keys…" });
    expect(waiting.getAttribute("aria-pressed")).toBe("true");
    expect(waiting.ownerDocument.activeElement).toBe(waiting);
    fireEvent.keyDown(waiting, { code: "ShiftLeft", key: "Shift", shiftKey: true });
    fireEvent.keyDown(waiting, { code: "Escape", key: "Escape" });
    expect(keys.map((key) => [key.code, key.shiftKey])).toEqual([
      ["ShiftLeft", true],
      ["Escape", false],
    ]);
    expect(closed).toEqual([]);
    expect(page).toEqual([]);
    // Idle again: keys reach the page and the dialog as usual.
    fireEvent.keyDown(screen.getByRole("button", { name: "Add shortcut" }), { code: "KeyA", key: "a" });
    expect(page).toEqual(["KeyA"]);
    view?.removeEventListener("keydown", listener);
  });

  it("stops waiting when pressed again", () => {
    render(<Recorder keys={[]} closed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Add shortcut" }));
    fireEvent.click(screen.getByRole("button", { name: "Press keys…" }));
    expect(screen.getByRole("button", { name: "Add shortcut" }).getAttribute("aria-pressed")).toBe("false");
  });
});
