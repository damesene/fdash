// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { isWalked, walkButtons } from "./button-walk.ts";

/** Two panels: the left one's tabs and path row stand apart, as on screen; one button is off, one is hidden. */
const PAGE = `
  <header>
    <div data-button-area="0"><div data-button-row>
      <button id="tab-a"></button><span aria-hidden="true"><button id="tab-x"></button></span><button id="tab-b"></button>
    </div></div>
    <div data-button-area="1"><div data-button-row><button id="other"></button></div></div>
  </header>
  <section data-button-area="0">
    <div data-button-row><button id="off" disabled></button><button id="crumb"></button></div>
    <button id="outside"></button>
  </section>
  <div role="menu"><button id="item"></button></div>`;

function open(): { readonly leave: ReturnType<typeof vi.fn> } {
  document.body.innerHTML = PAGE;
  const leave = vi.fn();
  walkButtons(document, 0, leave);
  return { leave };
}

/** Presses a key where the focus is; `false` when the walk took it. */
function press(key: string, modifiers: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
  return document.activeElement?.dispatchEvent(event) ?? true;
}

const focused = () => document.activeElement?.id;

afterEach(() => {
  // Ends a walk that a test left going on.
  document.dispatchEvent(new Event("pointerdown"));
  document.body.innerHTML = "";
});

describe("walking the buttons of a panel", () => {
  it("goes through all its rows with the arrows and around at the ends", () => {
    open();
    expect(focused()).toBe("tab-a");
    const seen = ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "Home", "End"].map((key) => {
      expect(press(key)).toBe(false);
      return focused();
    });
    expect(seen).toEqual(["tab-b", "crumb", "tab-a", "crumb", "tab-a", "crumb"]);
  });

  it("leaves with Escape, once", () => {
    const { leave } = open();
    expect(press("Escape")).toBe(false);
    expect(leave).toHaveBeenCalledOnce();
    expect(press("Escape")).toBe(true);
    expect(leave).toHaveBeenCalledOnce();
  });

  it("leaves Enter, Tab and chords to others", () => {
    open();
    for (const key of ["Enter", " ", "Tab"]) expect(press(key)).toBe(true);
    expect(press("ArrowRight", { altKey: true })).toBe(true);
    expect(focused()).toBe("tab-a");
  });

  it("ends when the focus goes elsewhere or the mouse is used", () => {
    open();
    const tab = document.getElementById("tab-a");
    expect(tab !== null && isWalked(tab)).toBe(true);
    document.getElementById("outside")?.focus();
    tab?.focus();
    expect(tab !== null && isWalked(tab)).toBe(false);
    expect(press("ArrowRight")).toBe(true);

    walkButtons(document, 0, vi.fn());
    document.dispatchEvent(new Event("pointerdown"));
    expect(press("ArrowRight")).toBe(true);
  });

  it("waits while the focus is in a menu, whose keys it leaves alone, and goes on after it", () => {
    const { leave } = open();
    document.getElementById("item")?.focus();
    for (const key of ["ArrowRight", "Escape"]) expect(press(key)).toBe(true);
    document.getElementById("tab-a")?.focus();
    expect(press("ArrowRight")).toBe(false);
    expect(focused()).toBe("tab-b");
    expect(press("Escape")).toBe(false);
    expect(leave).toHaveBeenCalledOnce();
  });

  it("does nothing in a panel without buttons", () => {
    document.body.innerHTML = `<button id="outside"></button>`;
    document.getElementById("outside")?.focus();
    walkButtons(document, 0, vi.fn());
    expect(focused()).toBe("outside");
    expect(press("Escape")).toBe(true);
  });
});
