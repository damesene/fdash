import { type ChildProcess, fork } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  API_VERSION,
  CoreStatusMessageSchema,
  type DesktopCoreMessage,
  DesktopCoreMessageSchema,
  encodeQuery,
} from "@fdash-app/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schemeFetch } from "../main/scheme-client.ts";
import { LinkedChannels, type LinkMessage } from "../test-support/linked-channels.ts";

const repo = fileURLToPath(new URL("../../../../", import.meta.url));

/**
 * The desktop app's core process outside Electron: the real entry under plain Node (the channels
 * multiplexed over the IPC link instead of Electron's ports), with the real core composition over
 * a real folder. Electron itself is covered by the desktop smoke test (docs/testing.md).
 */
describe("the desktop core process (real process, plain Node)", () => {
  let temp: string;
  let child: ChildProcess;
  let links: LinkedChannels;
  const statuses: unknown[] = [];
  let nextChannel = 0;

  beforeAll(async () => {
    const base = join(repo, ".test-tmp");
    mkdirSync(base, { recursive: true });
    temp = mkdtempSync(join(base, "desktop-core-"));
    mkdirSync(join(temp, "media", "docs"), { recursive: true });
    writeFileSync(join(temp, "media", "docs", "a.txt"), "hello desktop");
    mkdirSync(join(temp, "state"));
    writeFileSync(
      join(temp, "state", "fdash.yaml"),
      `version: 1\nroots:\n  - id: media\n    path: ${JSON.stringify(join(temp, "media"))}\n`,
    );
    child = fork(
      fileURLToPath(new URL("../../test-fixtures/node-core.mjs", import.meta.url)),
      ["--app-dir", repo, "--state-dir", join(temp, "state"), "--version", "9.9.9"],
      {
        execArgv: ["--conditions=@fdash-app/source"],
        serialization: "advanced",
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      },
    );
    links = new LinkedChannels((message) => child.send(message));
    const ready = new Promise<void>((resolve) => {
      child.on("message", (message: LinkMessage) => {
        const text = links.dispatch(message);
        if (text === undefined) return;
        statuses.push(CoreStatusMessageSchema.parse(JSON.parse(text.text)));
        resolve();
      });
    });
    await ready;
  }, 30_000);

  afterAll(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
    rmSync(temp, { recursive: true, force: true });
  });

  const open = (control: Record<string, unknown>) => {
    nextChannel += 1;
    const id = `c${nextChannel}`;
    child.send({ link: "text", text: JSON.stringify(control), channel: id } satisfies LinkMessage);
    return links.channel(id);
  };

  it("reports ready with its version", () => {
    expect(statuses).toEqual([{ type: "ready", version: "9.9.9" }]);
  });

  it("serves a window's JSON routes over its channel", async () => {
    const port = open({ type: "window", windowId: "1" });
    const reply = new Promise<DesktopCoreMessage>((resolve) =>
      port.onMessage((data) => resolve(DesktopCoreMessageSchema.parse(JSON.parse(String(data))))),
    );
    port.post(
      JSON.stringify({
        type: "call",
        id: 1,
        route: "listDirectory",
        request: { query: { path: "/media/docs" } },
      }),
    );
    expect(await reply).toMatchObject({
      type: "reply",
      id: 1,
      outcome: { ok: true, value: { entries: [{ displayName: "a.txt", kind: "file" }] } },
      versions: { apiVersion: API_VERSION, build: "9.9.9" },
    });
  });

  it("serves file content and the web app over the scheme", async () => {
    const fetchScheme = schemeFetch(async (request) => open({ type: "scheme", request }));
    const content = await fetchScheme(
      new Request(`fdash://app/api/v1/fs/content${encodeQuery({ path: "/media/docs/a.txt" })}`, {
        headers: { range: "bytes=6-" },
      }),
    );
    expect(content.status).toBe(206);
    expect(await content.text()).toBe("desktop");
    const missing = await fetchScheme(new Request("fdash://app/api/v1/roots"));
    expect(missing.status).toBe(404);
  });

  it("shuts down cleanly when asked", async () => {
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    child.send({ link: "text", text: JSON.stringify({ type: "shutdown" }) } satisfies LinkMessage);
    expect(await exited).toBe(0);
  });
});
