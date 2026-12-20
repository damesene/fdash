// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Dialog } from "./dialog.tsx";
import { UiRoot, useInputDensity } from "./ui-root.tsx";

afterEach(cleanup);

function Density() {
  return <output aria-label="Density">{useInputDensity()}</output>;
}

describe("UiRoot", () => {
  it("sets the density and theme attributes the tokens switch on", () => {
    const ref = createRef<HTMLDivElement>();
    const { rerender } = render(
      <UiRoot input="coarse" theme="dark" ref={ref}>
        <Density />
      </UiRoot>,
    );
    const root = ref.current;
    expect(root?.getAttribute("data-input")).toBe("coarse");
    expect(root?.getAttribute("data-theme")).toBe("dark");
    expect(screen.getByRole("status", { name: "Density" }).textContent).toBe("coarse");
    rerender(
      <UiRoot input="fine" theme="system" ref={ref}>
        <Density />
      </UiRoot>,
    );
    expect(root?.getAttribute("data-input")).toBe("fine");
    expect(root?.hasAttribute("data-theme")).toBe(false);
  });

  it("portals overlays inside itself, so they get the same tokens", () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <UiRoot input="coarse" theme="light" ref={ref}>
        <Dialog title="Settings" onClose={() => undefined}>
          <p>Body</p>
        </Dialog>
      </UiRoot>,
    );
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(ref.current?.contains(dialog)).toBe(true);
  });

  it("reports fine density outside a root", () => {
    render(<Density />);
    expect(screen.getByRole("status", { name: "Density" }).textContent).toBe("fine");
  });
});
