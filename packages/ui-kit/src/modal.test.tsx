// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Modal } from "./modal.tsx";
import { type InputDensity, UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

describe.each(["fine", "coarse"] as const)("Modal on %s input", (input: InputDensity) => {
  it("is a dialog named by its title that asks its owner to close on Escape", () => {
    const closed: string[] = [];
    render(
      <UiRoot input={input} theme="system">
        <Modal title="Properties" onClose={() => closed.push("closed")}>
          <p>Size: 3 KB</p>
        </Modal>
      </UiRoot>,
    );
    const dialog = screen.getByRole("dialog", { name: "Properties" });
    expect(dialog.textContent).toContain("Size: 3 KB");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(closed).toEqual(["closed"]);
  });

  it("takes the alertdialog role for a question that interrupts", () => {
    render(
      <UiRoot input={input} theme="system">
        <Modal title="Delete?" role="alertdialog" onClose={() => undefined}>
          <p>2 files</p>
        </Modal>
      </UiRoot>,
    );
    expect(screen.getByRole("alertdialog", { name: "Delete?" }).textContent).toContain("2 files");
  });
});
