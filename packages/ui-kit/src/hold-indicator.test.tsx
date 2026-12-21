// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HoldIndicator } from "./hold-indicator.tsx";

afterEach(cleanup);

describe("HoldIndicator", () => {
  it("sits at the pointer, hidden from assistive technology, and starts filling at once", () => {
    render(<HoldIndicator x={120} y={48} progress={0.25} durationMs={350} />);
    const ring = screen.getByTestId("hold-indicator");
    expect(ring.getAttribute("aria-hidden")).toBe("true");
    expect(ring.style.getPropertyValue("--x")).toBe("120px");
    expect(ring.style.getPropertyValue("--y")).toBe("48px");
    // A quarter full when it appears; the transition fills the rest over the duration.
    expect(ring.style.getPropertyValue("--hold-from")).toBe("75");
    expect(ring.style.getPropertyValue("--duration")).toBe("350ms");
    expect(ring.getAttribute("data-state")).toBe("filling");
  });

  it("clamps what the app passes", () => {
    render(<HoldIndicator x={0} y={0} progress={3} durationMs={-5} />);
    const ring = screen.getByTestId("hold-indicator");
    expect(ring.style.getPropertyValue("--hold-from")).toBe("0");
    expect(ring.style.getPropertyValue("--duration")).toBe("0ms");
  });
});
