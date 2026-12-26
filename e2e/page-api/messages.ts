import type { FrameToHost, HostToFrame } from "@fdash-app/contracts";
import { expect } from "@playwright/test";
import { patchPluginSettings } from "../fixtures/plugin-settings.ts";
import { patchSettings } from "../fixtures/work-root.ts";
import { at, jobIn, type Opened, type PageCase, SHOWN } from "./page-case.ts";

async function init({ api }: Opened): Promise<void> {
  const init = await api.init();
  expect(init).toMatchObject({ protocolVersion: 2, pluginId: "e2e-api", locale: "en" });
  expect(init.file).toMatchObject({ path: SHOWN, displayName: "shown.api" });
  expect(init).toMatchObject({ device: "computer", shown: true });
  expect(init.appKeys).toContain("Escape");
  expect(init.theme).toHaveProperty("--fd-surface");
  expect(init.capabilities).toContain("frame.kv");
}

async function theme({ api, request }: Opened): Promise<void> {
  const before = (await api.init()).theme;
  await patchSettings(request, { theme: "dark" });
  const { theme } = await api.hear("theme", (message) => message.theme["--fd-surface"] !== undefined);
  expect(Object.keys(theme).sort()).toEqual(Object.keys(before).sort());
  expect(theme["--fd-surface"]).not.toBe(before["--fd-surface"]);
}

async function contextChanged({ api, request }: Opened): Promise<void> {
  await patchSettings(request, { keymap: { "jobs.toggle": ["Ctrl+Alt+J"] } });
  const context = await api.hear("context.changed", ({ appKeys }) => appKeys.includes("Ctrl+Alt+J"));
  expect(context).toMatchObject({
    locale: "en",
    device: "computer",
    shown: true,
    settings: { greeting: "Hello" },
  });
  // A change of the plugin settings from elsewhere, and put back for the cases after this one.
  await patchPluginSettings(request, "e2e-api", { greeting: "Hi" });
  await api.hear("context.changed", ({ settings }) => settings?.greeting === "Hi");
  await patchPluginSettings(request, "e2e-api", { greeting: null });
}

async function jobChanged({ page, api }: Opened): Promise<void> {
  const { jobId } = await api.call("task.start", { taskId: "count", input: {} });
  await jobIn(api, jobId, "succeeded");
  // A page that is loaded again finds the job it left.
  await page.reload();
  await jobIn(api, jobId, "succeeded");
}

async function filesDropped({ app, api }: Opened): Promise<void> {
  const drag = await app.left.startDrag("other.api");
  await drag.over(api.frame);
  await drag.drop();
  const { files } = await api.hear("files.dropped");
  expect(files).toMatchObject([{ path: at("media", "other.api"), kind: "file" }]);
}

async function rpcResult({ api }: Opened): Promise<void> {
  await api.call("kv.list", {});
  expect(await api.hear("rpc.result")).toMatchObject({ id: 1 });
}

async function rpcError({ api }: Opened): Promise<void> {
  expect(await api.refused("stat", { path: SHOWN })).toBe("UNSUPPORTED");
  expect(await api.refused("stat", { path: "shown.api" })).toBe("VALIDATION_ERROR");
  expect(await api.hear("rpc.error")).toMatchObject({ id: 1 });
}

async function focusEnter({ api }: Opened): Promise<void> {
  await api.focus();
  await api.hear("focus.enter");
}

/** A case for every message fdash sends a page; without one for a new message `tsc -b` fails. */
export const FROM_FDASH: Readonly<Record<HostToFrame["type"], PageCase>> = {
  init: { slot: "viewer", run: init },
  theme: { slot: "viewer", run: theme },
  "context.changed": { slot: "viewer", run: contextChanged },
  "job.changed": { slot: "tab", run: jobChanged },
  "files.dropped": { slot: "tab", run: filesDropped },
  "rpc.result": { slot: "viewer", run: rpcResult },
  "rpc.error": { slot: "tab", run: rpcError },
  "focus.enter": { slot: "viewer", run: focusEnter },
};

async function ready({ api }: Opened): Promise<void> {
  // `init` is the answer to it.
  expect((await api.heard())[0]).toMatchObject({ type: "init" });
}

async function rpcCall({ api }: Opened): Promise<void> {
  expect(await api.call("stat", { path: SHOWN })).toMatchObject({ displayName: "shown.api" });
}

async function key({ app, api }: Opened): Promise<void> {
  const none = { ctrl: false, alt: false, shift: false, meta: false };
  await api.send({ type: "key", code: "Escape", ...none });
  await app.viewers.expectClosed("shown.api");
}

async function focusLeave({ api }: Opened): Promise<void> {
  await api.focus();
  await api.send({ type: "focus.leave" });
  await api.expectFocusLeft();
}

/** The same for every message a page sends. */
export const FROM_PAGE: Readonly<Record<FrameToHost["type"], PageCase>> = {
  ready: { slot: "viewer", run: ready },
  "rpc.call": { slot: "viewer", run: rpcCall },
  key: { slot: "viewer", run: key },
  "focus.leave": { slot: "viewer", run: focusLeave },
};
