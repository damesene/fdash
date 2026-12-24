import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import type { Core } from "@fdash-app/core-api";
import { OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createIsolationCore, type IsolationCore, untilStatus } from "../test-support/isolation-core.ts";
import { writeTestPlugin } from "../test-support/plugin-fixtures.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";

/** Small enough to reach at once, large enough for the plugin process itself (run from sources). */
const HEAP_LIMIT_MEGABYTES = 96;

/**
 * Which memory Linux writes to the core dump of a process that aborts, inherited by its children. A
 * process over its heap limit aborts, and it ends only when a dump handler has read the whole dump:
 * about 4 s under WSL, so the call ran into its timeout before the crash was seen.
 */
const DUMP_FILTER = "/proc/self/coredump_filter";

/**
 * What every plugin process is denied whatever its manifest says (brief 8.8, 12; M5-1, M5-12,
 * M5-17): a plugin host and a job's sandbox reach no network, not even the hosts the manifest
 * lists (a task's HTTP goes through its worker), and each runs under the configured heap limit,
 * so an over-allocating plugin ends as crashed while the server goes on.
 */
describe("plugin process limits", { timeout: 60_000 }, () => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;
  let listener: Server;
  let connections: number;
  let port: string;

  let dumped: string | undefined;

  beforeAll(() => {
    if (process.platform !== "linux") return;
    dumped = readFileSync(DUMP_FILTER, "utf8").trim();
    writeFileSync(DUMP_FILTER, "0");
  });

  afterAll(() => {
    if (dumped !== undefined) writeFileSync(DUMP_FILTER, `0x${dumped}`);
  });

  beforeEach(async () => {
    dir = createTempDir("plugin-limits");
    connections = 0;
    listener = createServer((socket) => {
      connections += 1;
      socket.end("HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n");
    });
    await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
    const address = listener.address();
    port = typeof address === "object" && address !== null ? String(address.port) : "";
    mkdirSync(join(dir.path, "media", "docs"), { recursive: true });
    // The plugin learns the port from the name of the selected file.
    writeFileSync(join(dir.path, "media", "docs", port), "");
    writeTestPlugin(join(dir.path, "builtin"), "netty", { network: ["127.0.0.1", `127.0.0.1:${port}`] });
  });

  afterEach(async () => {
    await isolated?.close();
    isolated = undefined;
    await new Promise((resolve) => listener.close(resolve));
    dir.remove();
  });

  async function start(): Promise<Core> {
    isolated = await createIsolationCore(dir.path, {
      builtinPluginsDir: join(dir.path, "builtin"),
      pluginMaxHeapMegabytes: HEAP_LIMIT_MEGABYTES,
    });
    return isolated.core;
  }

  const context = () => ({
    selection: [p(`/media/docs/${port}`)],
    cwd: p("/media/docs"),
    layout: "dual",
    pointer: "fine",
  });

  const invoke = (core: Core, command: string) =>
    core.useCases.invokePluginCommand.execute(OWNER_IDENTITY, "netty", `netty.${command}`, context());

  /** Retries `call` until it succeeds, for at most 15 s; answers its last result. */
  async function eventually<T extends { readonly ok: boolean }>(call: () => Promise<T>): Promise<T> {
    const until = Date.now() + 15_000;
    for (;;) {
      const result = await call();
      if (result.ok || Date.now() > until) return result;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  async function runTask(core: Core, task: string) {
    const outcome = unwrap(await invoke(core, `task-${task}`));
    if (outcome.type !== "task") throw new Error(`expected a task, got ${outcome.type}`);
    return outcome.job.job.id;
  }

  it("keeps a plugin host off the network although its manifest lists the host", async () => {
    const core = await start();
    const outcome = unwrap(await invoke(core, "net"));
    if (outcome.type !== "message") throw new Error(`expected a message, got ${outcome.type}`);
    const probe = JSON.parse(outcome.text) as { fetch: string; connect: string };
    expect(probe.fetch).toMatch(/^failed/);
    expect(probe.connect).toMatch(/^failed/);
    expect(connections).toBe(0);
  });

  it("keeps a task's sandbox off the network", async () => {
    const core = await start();
    const id = await runTask(core, "net");
    const done = await untilStatus(core, id, ["succeeded", "failed"]);
    expect(done.job.status, JSON.stringify(done.job.error)).toBe("succeeded");
    const [row] = unwrap(await core.useCases.getJobReport.execute(OWNER_IDENTITY, id)).rows;
    expect(row?.fetch).toMatch(/^failed/);
    expect(row?.connect).toMatch(/^failed/);
    expect(connections).toBe(0);
  });

  // The hog keeps about 320 MB, which Node's default heap limit allows: without the configured
  // limit the task succeeds and these tests fail (M5-29).
  it("ends a task's sandbox over its heap limit as crashed", async () => {
    const core = await start();
    const id = await runTask(core, "hog");
    const failed = await untilStatus(core, id, ["failed", "succeeded"], 30_000);
    expect(failed.job.status).toBe("failed");
    expect(failed.job.error).toMatchObject({ code: "PLUGIN_ERROR", details: { reason: "crashed" } });
    expect((await core.useCases.listRoots.execute(OWNER_IDENTITY)).length).toBeGreaterThan(0);
    const next = await untilStatus(core, await runTask(core, "pid"), ["failed", "succeeded"], 30_000);
    expect(next.job.status, JSON.stringify(next.job.error)).toBe("succeeded");
  });

  it("ends a plugin host over its heap limit and keeps serving the plugin", async () => {
    const core = await start();
    const hog = await invoke(core, "hog");
    expect(hog).toMatchObject({ ok: false, error: { code: "PLUGIN_ERROR", details: { reason: "crashed" } } });
    await expect
      .poll(() => isolated?.logger.records.map((record) => record.message))
      .toContain("Plugin host ended unexpectedly");
    // A crash restarts the host after the crash policy's first backoff (1 s, OQ-14 A).
    expect(await eventually(() => invoke(core, "echo"))).toMatchObject({
      ok: true,
      value: { type: "message", text: "selected 1" },
    });
  });
});
