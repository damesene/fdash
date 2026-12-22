import { RuntimeFailure, RuntimePeer, runtimeError } from "@fdash-app/adapters-node";
import type { HttpClient, HttpRequest, ManagedProcess, ProcessSpec } from "@fdash-app/application";
import { FakeClock, InMemoryRootRegistry, InMemoryVfs } from "@fdash-app/application/testing";
import { pluginRuntime, type WorkerJob } from "@fdash-app/contracts";
import { type JobProgress, ok, type RootId } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { runPluginTask } from "./plugin-task-runner.ts";

type PluginHandler = (
  method: string,
  params: Readonly<Record<string, unknown>>,
  host: RuntimePeer,
) => unknown;

const timers = {
  setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};
const helloReply = { sdkVersion: "0.1.0", requires: ["tasks"], uses: [] };

/** A sandbox process played in memory by a scripted plugin on the other end of the link. */
function sandbox(plugin: PluginHandler) {
  const exitListeners: ((code: number | null, signal: string | null) => void)[] = [];
  let toWorker: (message: unknown) => void = () => undefined;
  let exited = false;
  const signals: string[] = [];
  const streams = new Map<number, Promise<string>>();
  let nextStream = 0;
  const exit = (code: number | null, signal: string | null) => {
    if (exited) return;
    exited = true;
    for (const listener of exitListeners) listener(code, signal);
  };
  const pluginPeer: RuntimePeer = new RuntimePeer({
    link: {
      send: (message) => {
        if (exited) return false;
        queueMicrotask(() => toWorker(JSON.parse(JSON.stringify(message))));
        return true;
      },
    },
    serves: pluginRuntime.GUEST_METHODS,
    calls: pluginRuntime.HOST_METHODS,
    timers,
    handle: (method, params) =>
      method === "lifecycle.hello" ? helloReply : plugin(method, params, pluginPeer),
    unexpected: (error) => runtimeError("pluginError", String(error)),
    onProtocolError: () => undefined,
  });
  const child: ManagedProcess = {
    pid: 42,
    send: (message) => {
      if (exited) return false;
      queueMicrotask(() => pluginPeer.receive(JSON.parse(JSON.stringify(message))));
      return true;
    },
    onMessage: (listener) => {
      toWorker = listener;
    },
    onConnect: () => undefined,
    onDisconnect: () => undefined,
    // Streams toward the plugin (an HTTP body): recorded, readable through `streams`.
    openStream: () => {
      nextStream += 1;
      const id = nextStream;
      const chunks: Uint8Array[] = [];
      let done: (text: string) => void = () => undefined;
      streams.set(id, new Promise<string>((resolve) => (done = resolve)));
      return {
        id,
        write: async (chunk: Uint8Array) => void chunks.push(chunk),
        end: async () => done(Buffer.concat(chunks).toString("utf8")),
        abort: () => done("<aborted>"),
      };
    },
    onStream: () => undefined,
    // A well-behaved sandbox ends with its link.
    close: () => queueMicrotask(() => exit(0, null)),
    onExit: (listener) => void exitListeners.push(listener),
    kill: (signal) => {
      signals.push(signal);
      exit(null, signal);
    },
  };
  const specs: ProcessSpec[] = [];
  return {
    spawn: (spec: ProcessSpec) => (specs.push(spec), child),
    specs,
    streams,
    signals,
    crash: () => exit(1, null),
  };
}

const job: Extract<WorkerJob, { kind: "pluginTask" }> = {
  id: "j1",
  kind: "pluginTask",
  attempt: 1,
  task: { pluginId: "checksum", taskName: "hash", input: { n: 1 } },
  plugin: { id: "checksum", version: "1.0.0", directory: "/plugins/checksum", serverEntry: "dist/server.js" },
  caller: { userId: "owner", displayName: "Owner" },
  network: ["movies.example", "*.cdn.example:8443"],
  roots: [
    {
      id: "media",
      capabilities: {
        writable: false,
        caseSensitive: true,
        supportsSymlinks: false,
        supportsPosixPermissions: false,
      },
      provider: { type: "local", osPath: "/unused" },
    },
  ],
  sandbox: { entry: "/app/plugin-host.js", runtimeArgs: [], readPaths: ["/app"] },
  hello: {
    hostVersion: "test",
    sdkVersions: ["0.1.0"],
    capabilities: ["tasks", "job.progress", "job.ask", "kv.user"],
  },
};

function environment(spawn: (spec: ProcessSpec) => ManagedProcess, abort = new AbortController()) {
  const clock = new FakeClock();
  const progress: JobProgress[] = [];
  const questions: unknown[] = [];
  const stored: unknown[] = [];
  return {
    abort,
    progress,
    questions,
    stored,
    env: {
      spawn,
      roots: new InMemoryRootRegistry([new InMemoryVfs({ rootId: "media" as RootId, clock })]),
      signal: abort.signal,
      now: () => clock.now(),
      ...timers,
      progress: (update: JobProgress) => void progress.push(update),
      ask: async (question: unknown) => {
        questions.push(question);
        return { questionId: "q1", choice: "yes" };
      },
      store: async (request: unknown) => {
        stored.push(request);
        return { ok: true as const, value: "remembered" };
      },
      log: () => undefined,
    },
  };
}

describe("runPluginTask", () => {
  it("runs the task in a sandbox without writes, network or children and returns its result", async () => {
    const box = sandbox((method, params) => {
      expect(method).toBe("tasks.run");
      expect(params.request).toEqual({ taskId: "hash", input: { n: 1 } });
      return { report: { columns: [], rows: [] } };
    });
    const { env } = environment(box.spawn);
    expect(await runPluginTask(job, env)).toEqual({
      status: "succeeded",
      output: { report: { columns: [], rows: [] } },
    });
    expect(box.specs[0]).toMatchObject({
      entry: "/app/plugin-host.js",
      sameGroup: true,
      permissions: {
        fsRead: ["/app", "/plugins/checksum"],
        fsWrite: [],
        allowNetwork: false,
        allowChildProcess: false,
        allowWorkers: false,
      },
    });
  });

  it("serves progress, questions and the store to the task", async () => {
    const box = sandbox(async (_method, params, host) => {
      const call = (params.call as { id: number }).id;
      host.notify("job.progress", { call, update: { itemsDone: 1, itemsTotal: 2 } });
      const answer = await host.request("job.ask", {
        call,
        question: { title: "Go?", message: "Really", choices: [{ id: "yes", label: "Yes" }] },
      });
      const value = await host.request("kv.get", { call, scope: "user", key: "last" });
      return {
        report: {
          columns: [{ id: "a", title: "A", kind: "text" }],
          rows: [{ a: `${JSON.stringify(answer)} ${JSON.stringify(value)}` }],
        },
      };
    });
    const { env, progress, questions, stored } = environment(box.spawn);
    const outcome = await runPluginTask(job, env);
    expect(outcome).toMatchObject({
      status: "succeeded",
      output: {
        report: { rows: [{ a: '{"ok":true,"value":{"choice":"yes"}} {"ok":true,"value":"remembered"}' }] },
      },
    });
    expect(progress).toEqual([{ phase: "working", bytesDone: 0, itemsDone: 1, itemsTotal: 2 }]);
    expect(questions).toEqual([
      { kind: "choice", title: "Go?", message: "Really", choices: [{ id: "yes", label: "Yes" }] },
    ]);
    expect(stored).toEqual([{ method: "kv.get", scope: "user", key: "last" }]);
  });

  it("refuses host imports a task does not have", async () => {
    const box = sandbox(async (_method, params, host) => {
      const outcome = await host.request("outputs.mkdir", {
        call: (params.call as { id: number }).id,
        path: { rootId: "media", mounts: [], segments: [] },
      });
      if (!outcome.ok) throw new RuntimeFailure(outcome.error);
      return {};
    });
    const { env } = environment(box.spawn);
    const outcome = await runPluginTask(job, env);
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "PLUGIN_ERROR", details: { pluginId: "checksum", reason: "unsupported" } },
    });
  });

  it("makes the task's HTTP requests to hosts of its network permission and streams the body", async () => {
    const requests: HttpRequest[] = [];
    const http: HttpClient = {
      fetch: async (request) => {
        requests.push(request);
        return ok({
          status: 200,
          headers: [{ name: "content-type", value: "application/json" }],
          body: (async function* () {
            yield new TextEncoder().encode('{"year":');
            yield new TextEncoder().encode("1979}");
          })(),
        });
      },
    };
    const answers: unknown[] = [];
    const box = sandbox(async (_method, params, host) => {
      const call = (params.call as { id: number }).id;
      for (const url of [
        "https://movies.example/search?q=Alien",
        "http://movies.example:8080/",
        "https://evil.example/",
      ]) {
        const outcome = await host.request("http.fetch", {
          call,
          request: { method: "GET", url, headers: [{ name: "accept", value: "application/json" }] },
        });
        answers.push(outcome.ok ? outcome.value : outcome.error.code);
      }
      return {};
    });
    const { env } = environment(box.spawn);
    expect(await runPluginTask(job, { ...env, http })).toEqual({ status: "succeeded", output: {} });
    expect(requests.map((request) => [request.url, request.timeoutMs])).toEqual([
      ["https://movies.example/search?q=Alien", 30_000],
    ]);
    expect(answers).toEqual([
      { status: 200, headers: [{ name: "content-type", value: "application/json" }], body: 1 },
      "permissionDenied",
      "permissionDenied",
    ]);
    expect(await box.streams.get(1)).toBe('{"year":1979}');
  });

  it("answers http.fetch as unsupported in a worker without an HTTP client", async () => {
    const box = sandbox(async (_method, params, host) => {
      const outcome = await host.request("http.fetch", {
        call: (params.call as { id: number }).id,
        request: { method: "GET", url: "https://movies.example/", headers: [] },
      });
      if (!outcome.ok) throw new RuntimeFailure(outcome.error);
      return {};
    });
    const { env } = environment(box.spawn);
    expect(await runPluginTask(job, env)).toMatchObject({
      status: "failed",
      error: { details: { reason: "unsupported" } },
    });
  });

  it("cancels the task through $/cancel", async () => {
    const abort = new AbortController();
    const box = sandbox(
      () =>
        new Promise((_resolve, reject) => {
          // A plugin that stops on its own a little after the cancel: the outcome is "cancelled".
          setTimeout(() => reject(new RuntimeFailure(runtimeError("cancelled", "stop"))), 50);
        }),
    );
    const { env } = environment(box.spawn, abort);
    const running = runPluginTask(job, env);
    setTimeout(() => abort.abort(), 5);
    expect(await running).toEqual({ status: "cancelled" });
  });

  it("reports a sandbox that dies during the task as crashed", async () => {
    let crash = () => undefined as void;
    const box = sandbox(() => {
      setTimeout(crash, 5);
      return new Promise(() => undefined);
    });
    crash = box.crash;
    const { env } = environment(box.spawn);
    expect(await runPluginTask(job, env)).toMatchObject({
      status: "failed",
      error: { code: "PLUGIN_ERROR", details: { reason: "crashed" } },
    });
  });

  it("fails when the plugin needs a capability tasks do not offer", async () => {
    const box = sandbox(() => ({}));
    const { env } = environment(box.spawn);
    const limited = { ...job, hello: { ...job.hello, capabilities: ["kv.user"] } };
    expect(await runPluginTask(limited, env)).toMatchObject({
      status: "failed",
      error: { details: { reason: "handshake" } },
    });
  });
});
