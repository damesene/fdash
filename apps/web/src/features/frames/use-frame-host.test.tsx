// @vitest-environment happy-dom
import { FRAME_PROTOCOL_VERSION } from "@fdash-app/contracts";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FrameHostOptions, PAGE_START_LIMIT_MS, useFrameHost } from "./use-frame-host.ts";

afterEach(cleanup);
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

interface PageProps {
  readonly options: FrameHostOptions;
  readonly onFailed: (failed: boolean) => void;
}

function Page({ options, onFailed }: PageProps) {
  const host = useFrameHost(options);
  onFailed(host.failed);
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

function setup(from: Partial<FrameHostOptions> = {}) {
  let receive: (data: unknown) => void = () => undefined;
  const posted: unknown[] = [];
  const failed: boolean[] = [];
  const options: FrameHostOptions = {
    platform: {
      connectFrame: (_frame, onData) => {
        receive = onData;
        return {
          token: "test-token-0123456789abcdef",
          post: (message) => posted.push(message),
          theme: () => ({}),
          frameSize: () => ({ width: 1000, height: 500, devicePixelRatio: 1 }),
          close: () => undefined,
        };
      },
    },
    start: { pluginId: "acme", slot: "viewer" },
    context: { locale: "en", appKeys: [], device: "computer", shown: true },
    readsFiles: false,
    calls: {
      settings: () => Promise.resolve({ ok: true, value: {} }),
    } as unknown as FrameHostOptions["calls"],
    onKey: () => undefined,
    onFocusLeave: () => undefined,
    themeKey: "light",
  };
  const page = (changed: Partial<FrameHostOptions> = {}) => (
    <Page options={{ ...options, ...from, ...changed }} onFailed={(value) => failed.push(value)} />
  );
  const { rerender } = render(page());
  return {
    change: (changed: Partial<FrameHostOptions>) => rerender(page(changed)),
    ready: () => receive({ type: "ready", protocolVersion: FRAME_PROTOCOL_VERSION }),
    posted,
    failed,
  };
}

// The page is never hidden: its theme comes in its URL (m6-plan item 17). A page that does not
// start in time failed to load and the viewer offers Retry (m6-plan item 16).
describe("useFrameHost", () => {
  it("answers a page that starts with init and reports no failure", () => {
    const page = setup();
    act(() => page.ready());
    expect(page.posted.some((message) => (message as { type: string }).type === "init")).toBe(true);
    act(() => {
      vi.advanceTimersByTime(PAGE_START_LIMIT_MS + 1);
    });
    expect(page.failed.at(-1)).toBe(false);
  });

  it("reports a page that does not start in time as failed, until it starts after all", () => {
    const page = setup();
    act(() => {
      vi.advanceTimersByTime(PAGE_START_LIMIT_MS - 1);
    });
    expect(page.failed.at(-1)).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(page.failed.at(-1)).toBe(true);
    act(() => page.ready());
    expect(page.failed.at(-1)).toBe(false);
  });

  // A page lives as long as its tab: loading it again would lose the user's place in it.
  it("tells an open page about another language, keys or settings, and starts it only once", () => {
    const page = setup({ settings: true });
    act(() => page.ready());
    const situation = { device: "phone", shown: false } as const;
    const context = { locale: "cs", appKeys: ["Escape"], ...situation, settings: { wrap: true } };
    page.change({ context, start: { pluginId: "acme", slot: "viewer" } });
    page.change({ context: { ...context } });
    expect(page.posted.map((message) => (message as { type: string }).type)).toEqual([
      "init",
      "context.changed",
    ]);
    expect(page.posted.at(-1)).toEqual({ type: "context.changed", ...context });
  });
});
