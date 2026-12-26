// @vitest-environment happy-dom

import type { AppToDetached } from "@fdash-app/contracts";
import { type CoreClient, NO_LUGGAGE, type WindowOwnerLink } from "@fdash-app/web-core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createI18n } from "../i18n/i18n.ts";
import { fakePlatform } from "../test-support/fake-platform.ts";
import { DetachedApp } from "./detached-app.tsx";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** A core that never answers: the window has its tab without it. */
const client = new Proxy({} as CoreClient, {
  get: (_target, name) =>
    name === "subscribe"
      ? () => () => undefined
      : name === "pluginAssetUrl"
        ? () => "about:blank"
        : () => new Promise(() => undefined),
});

const NO_TAB = "This window has no tab any more";
const messages = () =>
  screen
    .queryAllByRole("status")
    .map((each) => each.textContent)
    .join("\n");

it("says no more that it has no tab once a busy main window sent it", async () => {
  let send: (message: AppToDetached) => void = () => undefined;
  const link: WindowOwnerLink = {
    windowId: "w1",
    post: () => undefined,
    onMessage: (listener) => {
      send = listener;
      return () => undefined;
    },
    close: () => undefined,
  };
  render(
    <DetachedApp
      client={client}
      platform={fakePlatform().platform}
      deviceState={{
        load: () => undefined,
        save: () => undefined,
        areSettingsTakenOver: () => true,
        rememberSettingsTakenOver: () => undefined,
      }}
      link={link}
      i18n={createI18n()}
    />,
  );
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  expect(messages()).toContain(NO_TAB);
  const data = {
    viewerId: "text.text",
    path: { rootId: "media", segments: ["notes.txt"] },
    opener: null,
    state: null,
  };
  await act(async () => {
    send({
      type: "tab",
      until: Number.MAX_SAFE_INTEGER,
      windowId: "w1",
      tab: { kind: "viewer", dataVersion: 2, data },
      luggage: NO_LUGGAGE,
    });
    await vi.advanceTimersByTimeAsync(100);
  });
  expect(screen.getByRole("region", { name: "notes.txt" })).toBeTruthy();
  expect(messages()).not.toContain(NO_TAB);
});
