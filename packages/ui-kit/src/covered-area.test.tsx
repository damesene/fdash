// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button.tsx";
import { CornerPanel } from "./corner-panel.tsx";
import { CoveredArea } from "./covered-area.tsx";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

describe("CoveredArea", () => {
  const onClose = vi.fn();
  const view = (covered: boolean) => (
    <UiRoot input="fine" theme="light">
      <CoveredArea covered={covered}>
        <CornerPanel label="Jobs" open pinned onClose={onClose} anchor={<Button>All jobs</Button>}>
          <Button>Cancel the job</Button>
        </CornerPanel>
      </CoveredArea>
      <Button>In front</Button>
    </UiRoot>
  );

  it("draws no floating panel while covered, which is back as it was afterwards", () => {
    const { container, rerender } = render(view(false));
    expect(screen.getByRole("button", { name: "Cancel the job" })).toBeTruthy();
    rerender(view(true));
    expect(screen.queryByRole("button", { name: "Cancel the job" })).toBeNull();
    // The covered part stays drawn, out of reach of the focus, clicks and keys.
    expect(container.innerHTML).toContain('inert=""');
    // No layer of the panel is left to take Escape from what is in front.
    expect(fireEvent.keyDown(screen.getByRole("button", { name: "In front" }), { key: "Escape" })).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    rerender(view(false));
    expect(screen.getByRole("button", { name: "Cancel the job" })).toBeTruthy();
  });
});
