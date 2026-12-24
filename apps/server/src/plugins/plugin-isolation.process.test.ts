import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import { CSRF_HEADER, ListPluginsResponseSchema } from "@fdash-app/contracts";
import type { Core } from "@fdash-app/core-api";
import { type JobId, OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIsolationCore, type IsolationCore, untilStatus } from "../test-support/isolation-core.ts";
import { TEST_PLUGIN_RUNTIMES, writeTestPlugin } from "../test-support/plugin-fixtures.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { createHttpServer } from "../transport/http/create-http-server.ts";

/**
 * The M5 plugin isolation suite (brief 8.1, 15.2): plugins in real plugin host processes next to
 * jobs in real worker processes. A plugin that hangs or crashes must not affect the server, the
 * HTTP API the UI uses, or a running job; after repeated crashes it is disabled automatically. The
 * same for JavaScript plugins and WebAssembly components (a trap ends the process, ADR-0037).
 */
describe.each(TEST_PLUGIN_RUNTIMES)("%s plugins in real host processes", (runtime) => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;
  let app: FastifyInstance | undefined;

  beforeEach(() => {
    dir = createTempDir("plugin-isolation");
    mkdirSync(join(dir.path, "media", "docs"), { recursive: true });
    mkdirSync(join(dir.path, "media", "out"));
    writeFileSync(join(dir.path, "media", "docs", "a.txt"), "hello");
    writeFileSync(join(dir.path, "media", "docs", "b.txt"), "bbb");
    writeFileSync(join(dir.path, "media", "out", "a.txt"), "old");
    for (const id of ["hung", "crashy", "steady"])
      writeTestPlugin(join(dir.path, "builtin"), id, { runtime });
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    await isolated?.close();
    isolated = undefined;
    dir.remove();
  });

  async function start(): Promise<Core> {
    isolated = await createIsolationCore(dir.path, {
      builtinPluginsDir: join(dir.path, "builtin"),
      pluginCallTimeoutMs: 1_000,
      // Short backoff, the brief's limit of 3 failures in the window.
      pluginCrashPolicy: { backoffMs: [50, 50, 50], windowMs: 600_000, maxFailures: 3 },
    });
    app = await createHttpServer(isolated.core, { publicUrl: null, version: "test", osPaths: [] });
    await app.ready();
    return isolated.core;
  }

  async function copy(core: Core, source: string): Promise<JobId> {
    const stored = unwrap(
      await core.useCases.preparePlan.execute(OWNER_IDENTITY, {
        kind: "copy",
        sources: [p(source)],
        targetDir: p("/media/out"),
        conflictPolicy: "ask",
      }),
    );
    return unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id)).job.id;
  }

  async function plugins() {
    const response = await app?.inject({ method: "GET", url: "/api/v1/plugins" });
    expect(response?.statusCode).toBe(200);
    return ListPluginsResponseSchema.parse(response?.json()).plugins;
  }

  const call = (core: Core, pluginId: string, command: string) =>
    core.pluginHosts.call(
      pluginId,
      {
        method: "commands.invoke",
        commandId: `${pluginId}.${command}`,
        context: { selection: [], layout: "dual", pointer: "fine" },
      },
      OWNER_IDENTITY,
    );
  const echoed = { type: "showMessage", level: "info", text: "selected 0" };

  it("keeps the server, the API and a running job working while a plugin hangs", async () => {
    const core = await start();
    // A job whose worker waits for an answer: alive the whole time.
    const waiting = await copy(core, "/media/docs/a.txt");
    await untilStatus(core, waiting, ["waitingInput"]);

    const started = Date.now();
    const [hung, listed] = await Promise.all([call(core, "hung", "hang"), plugins()]);
    expect(hung.ok ? undefined : hung.error.details).toMatchObject({ reason: "timeout" });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(listed.map((plugin) => plugin.status)).toEqual(["enabled", "enabled", "enabled"]);
    expect(core.pluginHosts.isActive("hung")).toBe(false);

    expect(unwrap(await call(core, "steady", "echo"))).toEqual(echoed);
    expect((await untilStatus(core, waiting, ["waitingInput"])).job.status).toBe("waitingInput");
    const other = await copy(core, "/media/docs/b.txt");
    expect((await untilStatus(core, other, ["succeeded", "failed"])).job.status).toBe("succeeded");
    expect(readFileSync(join(dir.path, "media", "out", "b.txt"), "utf8")).toBe("bbb");
    unwrap(await core.useCases.cancelJob.execute(OWNER_IDENTITY, waiting));
    await untilStatus(core, waiting, ["cancelled"]);
  }, 60_000);

  it("restarts a crashed host lazily and disables the plugin after three crashes", async () => {
    const core = await start();
    for (let crash = 1; crash <= 3; crash += 1) {
      const crashed = await call(core, "crashy", "crash");
      expect(crashed.ok).toBe(false);
      if (crash === 3) break;
      // The call is answered before the process has ended, and the next start waits for the backoff.
      await expect.poll(() => core.pluginHosts.isActive("crashy"), { timeout: 10_000 }).toBe(false);
      await expect
        .poll(() => call(core, "crashy", "echo"), { timeout: 10_000 })
        .toMatchObject({ ok: true, value: echoed });
    }
    const crashy = async () => (await plugins()).find((plugin) => plugin.id === "crashy");
    // The end of the process is counted, and the change stored, after the call was answered.
    await expect.poll(async () => (await crashy())?.status, { timeout: 10_000 }).toBe("autoDisabled");
    expect((await crashy())?.reason).toMatch(/^Disabled after 3 failures within 10 minutes/);
    const refused = await call(core, "crashy", "echo");
    expect(refused.ok ? undefined : refused.error.code).toBe("PLUGIN_ERROR");
    expect(unwrap(await call(core, "steady", "echo"))).toEqual(echoed);

    // The owner enables it again without a restart.
    const enabled = await app?.inject({
      method: "POST",
      url: "/api/v1/plugins/crashy/enable",
      headers: { [CSRF_HEADER]: "1" },
    });
    expect(enabled?.statusCode).toBe(200);
    expect(unwrap(await call(core, "crashy", "echo"))).toEqual(echoed);
  }, 60_000);
});
