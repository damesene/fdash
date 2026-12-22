// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STRIP_DROP_REGION_MARK, stripDropBox } from "./tab-strip-geometry.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const boxed = (box: DOMRect) => (element: HTMLElement | null) => {
  if (element !== null) vi.spyOn(element, "getBoundingClientRect").mockReturnValue(box);
};

describe("stripDropBox", () => {
  it("is the strip's marked region (a header column) around it, else the strip's own box", () => {
    const strips: HTMLElement[] = [];
    const keep = (box: DOMRect) => (element: HTMLElement | null) => {
      boxed(box)(element);
      if (element !== null) strips.push(element);
    };
    render(
      <>
        <div {...STRIP_DROP_REGION_MARK} ref={boxed(new DOMRect(0, 0, 600, 40))}>
          <div ref={keep(new DOMRect(120, 4, 200, 32))} />
        </div>
        <div ref={keep(new DOMRect(700, 4, 200, 32))} />
      </>,
    );
    const [inRegion, alone] = strips;
    if (inRegion === undefined || alone === undefined) throw new Error("The strips did not render");
    expect(stripDropBox(inRegion)).toEqual(new DOMRect(0, 0, 600, 40));
    expect(stripDropBox(alone)).toEqual(new DOMRect(700, 4, 200, 32));
  });
});
