// @vitest-environment happy-dom
import { FRAME_PROTOCOL_VERSION } from "@fdash-app/contracts";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FrameHostOptions, useFrameHost } from "./use-frame-host.ts";

afterEach(cleanup);
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

interface PageProps {
  readonly options: FrameHostOptions;
  readonly onShown: (shown: boolean) => void;
}

function Page({ options, onShown }: PageProps) {
  const host = useFrameHost(options);
  onShown(host.shown);
  // A plain element stands in for the iframe: the hook only hands it to `connectFrame`, and
  // happy-dom refuses to load iframe pages.
  return (
    <div
      ref={(element) => {
        if (element !== null) host.frameRef(element as unknown as HTMLIFrameElement);
      }}
    />
  );
}

function setup() {
  let receive: (data: unknown) => void = () => undefined;
  const posted: unknown[] = [];
  const shown: boolean[] = [];
  const options: FrameHostOptions = {
    platform: {
      connectFrame: (_frame, onData) => {
        receive = onData;
        return {
          token: "test-token",
          post: (message) => posted.push(message),
          theme: () => ({}),
          close: () => undefined,
        };
      },
    },
    start: { pluginId: "acme", slot: "viewer", locale: "en", appKeys: [] },
    readsFiles: false,
    calls: {} as FrameHostOptions["calls"],
    onKey: () => undefined,
    onFocusLeave: () => undefined,
    themeKey: "light",
  };
  render(<Page options={options} onShown={(value) => shown.push(value)} />);
  return { ready: () => receive({ type: "ready", protocolVersion: FRAME_PROTOCOL_VERSION }), posted, shown };
}

describe("useFrameHost reveal", () => {
  it("keeps the page hidden until it got its theme in init, then shows it", () => {
    const page = setup();
    expect(page.shown.at(-1)).toBe(false);
    act(() => page.ready());
    expect(page.posted.some((message) => (message as { type: string }).type === "init")).toBe(true);
    expect(page.shown.at(-1)).toBe(false);
    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(page.shown.at(-1)).toBe(true);
  });

  it("shows a page that never starts the protocol after the fallback", () => {
    const page = setup();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(page.shown.at(-1)).toBe(false);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(page.shown.at(-1)).toBe(true);
  });
});
