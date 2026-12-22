// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EMBEDDED_HOST, EmbeddedButton } from "./embedded-button.tsx";

// Icon buttons embedded in a tab or a job tile (owner decision 2026-12-21). Their geometry (the
// target clipped by the host, through any wrappers) is checked in Chromium: e2e `e2e/pages/embedded-targets.ts`.

afterEach(cleanup);

function renderHosted(log: string[], props: Partial<Parameters<typeof EmbeddedButton>[0]> = {}) {
  render(
    // biome-ignore lint/a11y/noStaticElementInteractions: a stand-in for the host's own activation (a tab, a chip).
    // biome-ignore lint/a11y/useKeyWithClickEvents: the stand-in host is only clicked through the button.
    <div className={EMBEDDED_HOST} onClick={() => log.push("host")}>
      <span>
        <span>
          <EmbeddedButton icon="dismiss" label="Close dst" onClick={() => log.push("button")} {...props} />
        </span>
      </span>
    </div>,
  );
}

describe("EmbeddedButton", () => {
  it("is a button named by its label, also as its tooltip", () => {
    renderHosted([]);
    const button = screen.getByRole("button", { name: "Close dst" });
    expect(button.getAttribute("title")).toBe("Close dst");
  });

  it("runs its action on a press that never reaches the host, also wrappers deep", () => {
    const log: string[] = [];
    renderHosted(log);
    fireEvent.click(screen.getByRole("button", { name: "Close dst" }));
    expect(log).toEqual(["button"]);
  });

  it("does nothing while disabled, and the press still does not reach the host", () => {
    const log: string[] = [];
    renderHosted(log, { disabled: true });
    const button = screen.getByRole("button", { name: "Close dst" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(log).toEqual([]);
  });

  it("stays in its host while hidden until a mouse is over the host, so its room stays", () => {
    // Hidden with `visibility` (the footprint stays; e2e: tabs stay put when switching), never
    // removed: the button is in the document either way.
    renderHosted([], { reveal: "hover" });
    expect(screen.getByRole("button", { name: "Close dst", hidden: true })).toBeTruthy();
  });
});
