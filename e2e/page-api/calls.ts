import type { FrameRpcMethod } from "@fdash-app/contracts";
import { expect } from "@playwright/test";
import { at, jobIn, type Opened, type PageCase, SHOWN } from "./page-case.ts";

async function listDirectory({ api }: Opened): Promise<void> {
  const { entries } = await api.call("listDirectory", { path: at("media") });
  expect(entries.map(({ displayName }) => displayName)).toEqual(
    expect.arrayContaining(["shown.api", "other.api", "a-red.png"]),
  );
  expect(await api.refused("listDirectory", { path: at("missing") })).toBe("NOT_FOUND");
}

async function stat({ api }: Opened): Promise<void> {
  expect(await api.call("stat", { path: SHOWN })).toMatchObject({ kind: "file", size: 5 });
}

async function fileUrl({ api }: Opened): Promise<void> {
  const { url } = await api.call("file.url", { path: at("media", "other.api") });
  expect(await api.read(url)).toMatchObject({ status: 200, text: "other" });
}

async function textUrl({ api }: Opened): Promise<void> {
  const { url } = await api.call("text.url", { path: at("media", "other.api") });
  const asked = `${url.replace("?", "/lines?")}&encoding=utf-8&line=2`;
  const line = '{"type":"line","line":1,"byte":0,"lines":1}';
  expect(await api.read(asked)).toMatchObject({ status: 200, text: `${line}\n{"type":"end","size":5}\n` });
  const all = `${url.replace("?", "/matches?")}&encoding=utf-8&query=A&limit=0`;
  expect(await api.read(all)).toMatchObject({ status: 200 });
  expect(await api.read(url.replace("/fs/text?", "/fs/cap?"))).toMatchObject({ status: 403 });
}

async function invokeCommand({ app, api }: Opened): Promise<void> {
  await api.focus();
  expect(await api.call("invokeCommand", { commandId: "e2e-api.say" })).toBeNull();
  await expect(app.notice).toHaveText("Said by the command");
  expect(await api.refused("invokeCommand", { commandId: "e2e-demo.greet" })).toBe("PERMISSION_DENIED");
}

async function openPath({ app, api }: Opened): Promise<void> {
  expect(await api.call("openPath", { path: at("src") })).toBeNull();
  await expect(app.right.tab("src")).toHaveAttribute("aria-selected", "true");
}

async function showMessage({ app, api }: Opened): Promise<void> {
  expect(await api.call("showMessage", { level: "info", text: "Said by the page" })).toBeNull();
  await expect(app.notice).toHaveText("Said by the page");
}

async function viewerShowing({ app, api }: Opened): Promise<void> {
  expect(await api.call("viewer.showing", { path: at("media", "other.api") })).toBeNull();
  await app.viewers.expectShowing("other.api");
  expect(await api.refused("viewer.showing", { path: at("src", "a.txt") })).toBe("PERMISSION_DENIED");
}

async function renditionUrl({ api }: Opened): Promise<void> {
  const path = at("media", "b-wide.png");
  const { url = "", edge } = await api.call("rendition.url", { path, edge: 200 });
  expect(edge).toBeGreaterThanOrEqual(200);
  expect(await api.read(url)).toMatchObject({
    status: 200,
    type: expect.stringMatching(/^image\//),
  });
}

async function settingsGet({ api }: Opened): Promise<void> {
  // The secret setting `key` never reaches a page.
  expect(await api.call("settings.get", {})).toEqual({ greeting: "Hello" });
}

async function settingsSet({ api }: Opened): Promise<void> {
  expect(await api.call("settings.set", { values: { greeting: "Hi" } })).toEqual({ greeting: "Hi" });
  expect(await api.call("settings.get", {})).toEqual({ greeting: "Hi" });
  // Neither a secret nor a field the plugin does not have; nothing changes then.
  for (const field of ["key", "other"]) {
    const values = { greeting: "No", [field]: "x" };
    expect(await api.refused("settings.set", { values })).toBe("VALIDATION_ERROR");
  }
  // The server keeps it for the cases after this one.
  expect(await api.call("settings.set", { values: { greeting: "Hello" } })).toEqual({ greeting: "Hello" });
}

async function stateSave({ page, api }: Opened): Promise<void> {
  expect((await api.init()).state).toBeUndefined();
  expect(await api.call("state.save", { path: SHOWN, state: { line: 7 } })).toBeNull();
  await page.reload();
  expect((await api.init()).state).toEqual({ line: 7 });
}

async function taskStart({ api }: Opened): Promise<void> {
  const { jobId } = await api.call("task.start", { taskId: "count", input: {}, title: "Counting" });
  expect((await jobIn(api, jobId, "succeeded")).job).toMatchObject({ kind: "task", taskId: "count" });
}

async function taskCancel({ api }: Opened): Promise<void> {
  const { jobId } = await api.call("task.start", { taskId: "wait", input: {} });
  await jobIn(api, jobId, "waitingInput");
  expect(await api.call("task.cancel", { jobId })).toBeNull();
  await jobIn(api, jobId, "cancelled");
  expect(await api.refused("task.cancel", { jobId: "another-job" })).toBe("NOT_FOUND");
}

async function kvGet({ api }: Opened): Promise<void> {
  expect(await api.call("kv.get", { key: "get/none" })).toEqual({});
  await api.call("kv.set", { key: "get/one", value: { n: 1 } });
  expect(await api.call("kv.get", { key: "get/one" })).toEqual({ value: { n: 1 } });
}

async function kvSet({ api }: Opened): Promise<void> {
  for (const value of ["first", ["second"]]) {
    expect(await api.call("kv.set", { key: "set/one", value })).toBeNull();
    expect(await api.call("kv.get", { key: "set/one" })).toEqual({ value });
  }
  const large = { key: "set/large", value: "x".repeat(65 * 1024) };
  expect(await api.refused("kv.set", large)).toBe("VALIDATION_ERROR");
}

async function kvDelete({ api }: Opened): Promise<void> {
  await api.call("kv.set", { key: "delete/one", value: true });
  // Again it is no error.
  for (const _ of [1, 2]) expect(await api.call("kv.delete", { key: "delete/one" })).toBeNull();
  expect(await api.call("kv.get", { key: "delete/one" })).toEqual({});
}

async function kvList({ api }: Opened): Promise<void> {
  for (const key of ["list/b", "list/a", "other"]) await api.call("kv.set", { key, value: 1 });
  expect(await api.call("kv.list", { prefix: "list/" })).toEqual({ keys: ["list/a", "list/b"] });
  expect((await api.call("kv.list", {})).keys).toEqual(expect.arrayContaining(["list/a", "other"]));
}

/** A case for every call a page can make (`FRAME_RPC`); without one for a new call `tsc -b` fails. */
export const CALLS: Readonly<Record<FrameRpcMethod, PageCase>> = {
  listDirectory: { slot: "viewer", run: listDirectory },
  stat: { slot: "viewer", run: stat },
  "file.url": { slot: "viewer", run: fileUrl },
  "text.url": { slot: "viewer", run: textUrl },
  invokeCommand: { slot: "viewer", run: invokeCommand },
  openPath: { slot: "tab", run: openPath },
  showMessage: { slot: "viewer", run: showMessage },
  "viewer.showing": { slot: "viewer", run: viewerShowing },
  "rendition.url": { slot: "viewer", run: renditionUrl },
  "settings.get": { slot: "viewer", run: settingsGet },
  "settings.set": { slot: "viewer", run: settingsSet },
  "state.save": { slot: "viewer", run: stateSave },
  "task.start": { slot: "tab", run: taskStart },
  "task.cancel": { slot: "tab", run: taskCancel },
  "kv.get": { slot: "viewer", run: kvGet },
  "kv.set": { slot: "tab", run: kvSet },
  "kv.delete": { slot: "viewer", run: kvDelete },
  "kv.list": { slot: "viewer", run: kvList },
};
