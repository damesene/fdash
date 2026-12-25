import { describe, expect, it } from "vitest";
import { ApiErrorSchema, ERROR_CODES, VfsPathSchema } from "./common.ts";
import { EntrySchema } from "./entries.ts";
import { routes } from "./http/routes.ts";
import {
  announcedWorkerProtocolVersion,
  incompatibleWorkerProtocolDetails,
  SupervisorToWorkerSchema,
  WORKER_PROTOCOL_VERSION,
  WorkerToSupervisorSchema,
} from "./ipc/worker-protocol.ts";
import { JobLabelSchema } from "./job-label.ts";
import { JobSchema } from "./jobs.ts";
import { PlanSchema } from "./plans.ts";
import { parsePluginManifest } from "./plugins/manifest.ts";
import { ListPluginsResponseSchema, PluginSchema } from "./plugins/plugin-dto.ts";
import { UserSettingsResponseSchema } from "./settings.ts";
import { RestartRequestSchema, RestartStateSchema } from "./system.ts";
import { pathDto } from "./test-paths.ts";
import { readWsServerFrame, WsClientMessageSchema, WsServerMessageSchema } from "./ws.ts";

/** SHA-256 of "hello". */
const HELLO_SHA256 = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";

const plan = {
  id: "plan-1",
  title: "Copy",
  origin: { kind: "core" },
  operations: [
    { type: "copy", from: pathDto("/media/a"), to: pathDto("/backup/a") },
    { type: "writeFile", path: pathDto("/media/a.nfo"), size: 5, sha256: HELLO_SHA256 },
  ],
  conflictPolicy: "ask",
  requiresConfirmation: false,
} as const;

const job = {
  id: "job-1",
  kind: "plan",
  status: "running",
  label: { kind: "copy", items: { names: ["a"], count: 1 }, target: pathDto("/backup") },
  plan,
  progress: { phase: "working", bytesDone: 10, bytesTotal: 20, itemsDone: 1, itemsTotal: 2 },
  createdAt: 1,
  startedAt: 2,
  attempt: 1,
} as const;

describe("shared shapes", () => {
  it.each([
    pathDto("/media"),
    pathDto("/media/a/b"),
    { rootId: "my_root-2", segments: ["x y", "a:b", "c/d", { bytes: "/w==" }] },
    pathDto("/media/a.zip//acme-zip.zip:/x"),
  ])("accepts path %j", (value) => {
    expect(VfsPathSchema.safeParse(value).success).toBe(true);
  });

  it.each([
    "/media/a",
    { rootId: "Media", segments: [] },
    { rootId: "media", segments: [""] },
    { rootId: "media", segments: [{ bytes: "not base64!" }] },
    { rootId: "media", segments: [], extra: 1 },
    {
      rootId: "media",
      mount: { source: { rootId: "media", segments: ["a.zip"] }, providerId: "zip" },
      segments: [],
    },
  ])("rejects path %j", (value) => {
    expect(VfsPathSchema.safeParse(value).success).toBe(false);
  });

  it("round-trips plans and jobs unchanged", () => {
    expect(PlanSchema.parse(plan)).toEqual(plan);
    expect(JobSchema.parse(job)).toEqual(job);
  });

  it.each([
    { kind: "copy", items: { names: ["a.txt"], count: 1 } },
    { kind: "move", items: { names: ["a", { bytes: "/w==" }], count: 12 }, target: pathDto("/work/dst") },
    { kind: "delete", items: { names: [], count: 3 } },
    { kind: "rename", items: { names: ["a.txt"], count: 1 }, newName: "b.txt" },
    { kind: "newFolder", items: { names: ["x"], count: 1 }, target: pathDto("/work") },
    { kind: "plugin", pluginId: "archive-zip", commandId: "archive-zip.unpack", title: "Unpack backup.zip" },
    { kind: "plugin", pluginId: "checksum", title: "SHA-256", items: { names: ["a"], count: 1 } },
    { kind: "upload", items: { names: ["a.txt", "photos"], count: 12 }, target: pathDto("/work/in") },
    { kind: "text", text: 'Copy "a.txt" to /work/dst' },
  ])("round-trips the job label $kind unchanged", (label) => {
    expect(JobLabelSchema.parse(label)).toEqual(label);
  });

  it("refuses a job label with a text sentence, too many names or an unknown kind", () => {
    expect(JobSchema.safeParse({ ...job, label: "Copy" }).success).toBe(false);
    const items = { names: ["a", "b", "c"], count: 3 };
    expect(JobLabelSchema.safeParse({ kind: "delete", items }).success).toBe(false);
    expect(JobLabelSchema.safeParse({ kind: "share", items: { names: [], count: 1 } }).success).toBe(false);
    // An upload always names its target folder.
    expect(JobLabelSchema.safeParse({ kind: "upload", items: { names: [], count: 1 } }).success).toBe(false);
    expect(JobLabelSchema.safeParse({ kind: "newFolder", items: { names: [], count: 1 } }).success).toBe(
      false,
    );
  });

  it("accepts file times before 1970 and rejects fractional ones", () => {
    const entry = {
      path: pathDto("/media/old.txt"),
      displayName: "old.txt",
      kind: "file",
      size: 1,
      mtimeMs: -86_400_000,
      isHidden: false,
    };
    expect(EntrySchema.safeParse(entry).success).toBe(true);
    expect(EntrySchema.safeParse({ ...entry, mtimeMs: 1.5 }).success).toBe(false);
  });

  it("accepts an optional non-negative whole child count", () => {
    const folder = {
      path: pathDto("/media/Movies"),
      displayName: "Movies",
      kind: "directory",
      mtimeMs: 0,
      isHidden: false,
    };
    expect(EntrySchema.safeParse(folder).success).toBe(true);
    expect(EntrySchema.safeParse({ ...folder, childCount: 0 }).success).toBe(true);
    expect(EntrySchema.safeParse({ ...folder, childCount: 12 }).success).toBe(true);
    expect(EntrySchema.safeParse({ ...folder, childCount: -1 }).success).toBe(false);
    expect(EntrySchema.safeParse({ ...folder, childCount: 1.5 }).success).toBe(false);
  });

  it("carries a writeFile operation's size and digest, never its content (P-13)", () => {
    const withOperation = (operation: Record<string, unknown>) => ({ ...plan, operations: [operation] });
    const write = { type: "writeFile", path: pathDto("/media/a"), size: 5, sha256: HELLO_SHA256 };
    const parsed = PlanSchema.parse(withOperation({ ...write, contentBase64: "aGVsbG8=" }));
    expect(parsed.operations[0]).toEqual(write);
    expect(PlanSchema.safeParse(withOperation({ ...write, sha256: "ABC" })).success).toBe(false);
    expect(
      PlanSchema.safeParse(withOperation({ ...write, sha256: HELLO_SHA256.toUpperCase() })).success,
    ).toBe(false);
    expect(PlanSchema.safeParse(withOperation({ ...write, size: -1 })).success).toBe(false);
    const { size: _size, ...withoutSize } = write;
    expect(PlanSchema.safeParse(withOperation(withoutSize)).success).toBe(false);
  });

  it("only accepts known error codes in error bodies", () => {
    expect(ApiErrorSchema.safeParse({ error: { code: "NOT_FOUND", message: "x" } }).success).toBe(true);
    expect(ApiErrorSchema.safeParse({ error: { code: "TEAPOT", message: "x" } }).success).toBe(false);
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });
});

describe("HTTP route table", () => {
  const entries = Object.entries(routes);

  it("has unique method and path pairs", () => {
    const keys = entries.map(([, route]) => `${route.method} ${route.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("marks exactly the non-GET routes as mutating", () => {
    for (const [name, route] of entries) {
      expect([name, route.mutating]).toEqual([name, route.method !== "GET"]);
    }
  });

  it("declares a params schema exactly when the path has parameters", () => {
    for (const [name, route] of entries) {
      const hasParams = route.path.includes(":");
      expect([name, "params" in route]).toEqual([name, hasParams]);
    }
  });

  it("accepts job status lists in the query string as text", () => {
    expect(routes.listJobs.query.parse({ status: "running,queued" })).toEqual({ status: "running,queued" });
    expect(routes.listJobs.query.safeParse({ status: "running," }).success).toBe(false);
    expect(routes.listJobs.query.safeParse({ status: "running,nope" }).success).toBe(false);
  });

  it("takes the text form of a path and plain flags in query strings", () => {
    expect(routes.listDirectory.query.parse({ path: "/media" })).toEqual({ path: "/media" });
    expect(routes.listDirectory.query.parse({ path: "/media", hidden: "true" }).hidden).toBe("true");
    expect(routes.listDirectory.query.safeParse({ path: "/media", hidden: "yes" }).success).toBe(false);
  });
});

describe("WebSocket messages", () => {
  it("accepts the mounts in use and caps their number", () => {
    const inUse = (count: number) =>
      WsClientMessageSchema.safeParse({
        type: "mounts.inUse",
        paths: Array(count).fill(pathDto("/media/a")),
      });
    expect(inUse(200).success).toBe(true);
    expect(inUse(201).success).toBe(false);
    expect(WsClientMessageSchema.safeParse({ type: "subscribeAll" }).success).toBe(false);
  });

  it("reads a job.removed event with the removed job's id", () => {
    const removed = { seq: 4, type: "job.removed", version: 1, payload: { id: "job-1" } };
    expect(readWsServerFrame(removed)).toEqual({ kind: "event", seq: 4, message: removed });
    expect(readWsServerFrame({ ...removed, payload: {} })).toEqual({ kind: "invalid" });
  });

  it("wraps every server event in the envelope { seq, type, version, payload }", () => {
    const message = { seq: 7, type: "job.updated", version: 7, payload: { job } };
    expect(WsServerMessageSchema.parse(message)).toEqual(message);
    expect(WsServerMessageSchema.safeParse({ type: "job.updated", job }).success).toBe(false);
    expect(WsServerMessageSchema.safeParse({ ...message, version: 8 }).success).toBe(false);
  });

  it("starts with hello and welcome, and can resume or resync", () => {
    expect(WsClientMessageSchema.safeParse({ type: "hello", apiVersion: "1.0.0" }).success).toBe(true);
    expect(WsClientMessageSchema.safeParse({ type: "hello", apiVersion: "1.0.0", lastSeq: 41 }).success).toBe(
      true,
    );
    const welcome = {
      seq: 42,
      type: "welcome",
      version: 1,
      payload: { apiVersion: "1.0.0", build: "2026.12.19", startId: "s1", resumed: false },
    };
    expect(WsServerMessageSchema.parse(welcome)).toEqual(welcome);
    expect(
      WsServerMessageSchema.safeParse({ seq: 42, type: "resync", version: 1, payload: {} }).success,
    ).toBe(true);
  });

  it("reads messages of a newer server without losing their seq (G34)", () => {
    const updated = { seq: 3, type: "job.updated", version: 7, payload: { job: { ...job, newField: 1 } } };
    const read = readWsServerFrame(updated);
    expect(read.kind).toBe("event");
    expect(read.kind === "event" && read.message.payload).toEqual({ job });
    expect(readWsServerFrame({ ...updated, extra: true }).kind).toBe("event");
    expect(readWsServerFrame({ seq: 4, type: "jobs.archived", version: 1, payload: {} })).toEqual({
      kind: "unknownType",
      seq: 4,
    });
    expect(readWsServerFrame({ ...updated, seq: 5, version: 8 })).toEqual({ kind: "unknownVersion", seq: 5 });
    // job.updated is version 7 since API 5.5 (the `invalidName` question, G45); a payload of an
    // older version is not read either.
    expect(readWsServerFrame({ ...updated, seq: 6, version: 6 })).toEqual({ kind: "unknownVersion", seq: 6 });
    expect(readWsServerFrame({ ...updated, payload: { job: { id: "x" } } })).toEqual({ kind: "invalid" });
    expect(readWsServerFrame({ type: "job.updated" })).toEqual({ kind: "invalid" });
  });
});

describe("worker IPC protocol", () => {
  it("requires the current protocol version in start and ready", () => {
    const start = {
      type: "start",
      protocolVersion: WORKER_PROTOCOL_VERSION,
      job: {
        id: "job-1",
        kind: "plan",
        attempt: 1,
        plan,
        writeFileStreams: [{ operationIndex: 1, stream: 1 }],
        roots: [
          {
            id: "media",
            capabilities: {
              writable: true,
              caseSensitive: true,
              supportsSymlinks: true,
              supportsPosixPermissions: true,
            },
            provider: { type: "local", osPath: "/data/media" },
          },
        ],
        plugins: [],
        recordedSteps: [],
        verifyCrossDeviceMoveWithChecksum: false,
      },
      heartbeatIntervalMs: 2000,
      synchronousFileCalls: true,
    };
    expect(SupervisorToWorkerSchema.safeParse(start).success).toBe(true);
    expect(SupervisorToWorkerSchema.safeParse({ ...start, protocolVersion: 99 }).success).toBe(false);
    const { writeFileStreams: _streams, ...withoutStreams } = start.job;
    expect(SupervisorToWorkerSchema.safeParse({ ...start, job: withoutStreams }).success).toBe(false);
    expect(WorkerToSupervisorSchema.safeParse({ type: "ready", protocolVersion: 99 }).success).toBe(false);
  });

  it("starts a plugin task with its plugin, sandbox, caller and readable roots", () => {
    const task = {
      type: "start",
      protocolVersion: WORKER_PROTOCOL_VERSION,
      job: {
        id: "job-2",
        kind: "pluginTask",
        attempt: 1,
        task: { pluginId: "p", taskName: "t", input: {} },
        plugin: { id: "p", version: "1.0.0", directory: "/plugins/p", serverEntry: "dist/server.js" },
        caller: { userId: "owner", displayName: "Owner" },
        writableRoots: ["media"],
        roots: [
          {
            id: "media",
            capabilities: {
              writable: false,
              caseSensitive: true,
              supportsSymlinks: true,
              supportsPosixPermissions: true,
            },
            provider: { type: "local", osPath: "/data" },
          },
        ],
        network: ["api.themoviedb.org"],
        sandbox: { entry: "/app/plugin-host.js", runtimeArgs: [], readPaths: ["/plugins/p"] },
        hello: { hostVersion: "1.0.0", sdkVersions: ["0.1.0"], capabilities: ["tasks"] },
      },
      heartbeatIntervalMs: 2000,
      synchronousFileCalls: true,
    };
    expect(SupervisorToWorkerSchema.safeParse(task).success).toBe(true);
    // Protocol 7: the hosts of the manifest's network permission travel with every task.
    const { network: _network, ...withoutNetwork } = task.job;
    expect(SupervisorToWorkerSchema.safeParse({ ...task, job: withoutNetwork }).success).toBe(false);
    const { sandbox: _sandbox, ...withoutSandbox } = task.job;
    expect(SupervisorToWorkerSchema.safeParse({ ...task, job: withoutSandbox }).success).toBe(false);
  });

  it("announces temporary files as VfsPaths, never as OS paths", () => {
    const started = { type: "stepStarted", ref: "0:a" };
    expect(
      WorkerToSupervisorSchema.safeParse({
        ...started,
        partial: pathDto("/media/dir/.fdash-partial-job-1-3"),
      }).success,
    ).toBe(true);
    expect(WorkerToSupervisorSchema.safeParse({ ...started, partial: "/config/fdash.db" }).success).toBe(
      false,
    );
  });

  it("rejects malformed worker messages", () => {
    expect(WorkerToSupervisorSchema.safeParse({ type: "heartbeat" }).success).toBe(false);
    expect(WorkerToSupervisorSchema.safeParse({ type: "stepsDone", steps: [] }).success).toBe(false);
    expect(WorkerToSupervisorSchema.safeParse({ type: "result", status: "exploded" }).success).toBe(false);
    expect(WorkerToSupervisorSchema.safeParse("hello").success).toBe(false);
  });

  it("describes an incompatible protocol with both versions as JSON text, whatever the peer sent", () => {
    expect(incompatibleWorkerProtocolDetails({ worker: 3, server: WORKER_PROTOCOL_VERSION })).toEqual({
      reason: "incompatibleWorkerProtocol",
      workerVersion: "3",
      serverVersion: String(WORKER_PROTOCOL_VERSION),
    });
    expect(incompatibleWorkerProtocolDetails({ worker: WORKER_PROTOCOL_VERSION, server: "v3" })).toEqual({
      reason: "incompatibleWorkerProtocol",
      workerVersion: String(WORKER_PROTOCOL_VERSION),
      serverVersion: '"v3"',
    });
    expect(incompatibleWorkerProtocolDetails({ worker: undefined, server: 2 }).workerVersion).toBe(
      "undefined",
    );
  });

  it("reads the announced protocol version of a first message before validating it", () => {
    expect(announcedWorkerProtocolVersion({ type: "ready", protocolVersion: "v9", junk: 1 }, "ready")).toBe(
      "v9",
    );
    expect(announcedWorkerProtocolVersion({ type: "start", protocolVersion: 3 }, "start")).toBe(3);
    expect(announcedWorkerProtocolVersion({ type: "start", protocolVersion: 3 }, "ready")).toBeUndefined();
    expect(announcedWorkerProtocolVersion({ type: "heartbeat" }, "ready")).toBeUndefined();
    expect(announcedWorkerProtocolVersion(null, "ready")).toBeUndefined();
    expect(announcedWorkerProtocolVersion("ready", "ready")).toBeUndefined();
  });
});

describe("plugin manifest (M5 draft)", () => {
  const manifest = {
    id: "movie-organizer",
    name: "Movie Organizer",
    version: "1.0.0",
    sdk: "^1.0.0",
    entry: { server: "server.js" },
  };

  it("accepts the brief's example shape and x- extensions", () => {
    expect(parsePluginManifest({ ...manifest, "x-homepage": "https://example.org" }).success).toBe(true);
  });

  it("rejects unknown top-level fields without the x- prefix", () => {
    expect(parsePluginManifest({ ...manifest, homepage: "https://example.org" }).success).toBe(false);
  });
});

describe("restart and plugin lifecycle", () => {
  const state = {
    status: "scheduled",
    mode: "afterJobs",
    requestedAt: 5,
    pendingChanges: true,
    runningJobs: 2,
    startId: "s1",
  };

  it("round-trips the restart state, its WebSocket event and requests", () => {
    expect(RestartStateSchema.parse(state)).toEqual(state);
    const event = { seq: 1, type: "system.restart", version: 1, payload: { state } };
    expect(WsServerMessageSchema.parse(event)).toEqual(event);
    expect(RestartRequestSchema.safeParse({ mode: "later" }).success).toBe(false);
    const common = { pendingChanges: false, runningJobs: 0, startId: "s1" };
    expect(RestartStateSchema.safeParse({ status: "idle", ...common }).success).toBe(true);
    expect(RestartStateSchema.safeParse({ status: "idle", mode: "now", ...common }).success).toBe(false);
    expect(
      RestartStateSchema.safeParse({ status: "scheduled", mode: "now", requestedAt: 1, ...common }).success,
    ).toBe(false);
    expect(RestartStateSchema.safeParse({ status: "restarting", mode: "now", ...common }).success).toBe(
      false,
    );
    expect(routes.requestRestart.mutating && routes.cancelRestart.mutating).toBe(true);
  });

  it("describes pending plugin changes", () => {
    const plugin = {
      id: "checksum",
      name: "Checksum",
      version: "1.0.0",
      source: "installed",
      status: "enabled",
      permissions: { fs: "read", network: [] },
      commands: [],
      pending: { kind: "upgrade", version: "1.1.0" },
    };
    expect(
      ListPluginsResponseSchema.parse({ plugins: [plugin], restartRequired: true }).plugins[0]?.pending,
    ).toEqual({
      kind: "upgrade",
      version: "1.1.0",
    });
    expect(PluginSchema.safeParse({ ...plugin, pending: { kind: "upgrade" } }).success).toBe(false);
  });
});

describe("revisions of user data", () => {
  it("names the base revision in If-Match and creates collection items without one", async () => {
    const { UserSettingsPatchSchema } = await import("./settings.ts");
    const { parseRevisionTag, revisionTag } = await import("./http/route.ts");
    expect(routes.updateSettings.revision).toBe("required");
    expect(routes.deleteUserDataItem.revision).toBe("required");
    expect(routes.saveUserDataItem.revision).toBe("optional");
    expect(UserSettingsPatchSchema.safeParse({ theme: "dark" }).success).toBe(true);
    expect(UserSettingsPatchSchema.safeParse({ colour: "red" }).success).toBe(false);
    expect(parseRevisionTag(revisionTag(7))).toBe(7);
    for (const bad of ['W/"7"', "7", '"07"', '"7", "8"', "*"])
      expect(parseRevisionTag(bad), bad).toBeUndefined();
  });
});

describe("response enums (decisions log, G34)", () => {
  it("tolerate added fields but refuse an unknown enum value, which needs a new API major version", () => {
    const stored = {
      revision: 1,
      settings: {
        theme: "dark",
        dateFormat: "iso",
        sizeFormat: "binary",
        keymap: {},
        defaultConflictPolicy: "ask",
        newTabLocation: "home",
        defaultViewMode: "details",
        defaultSort: { key: "name", dir: "asc" },
        showHidden: false,
        actionBar: { browsing: ["view.refresh"], selection: [] },
        defaultViewers: { ".log": "text-viewer.text" },
      },
    };
    expect(UserSettingsResponseSchema.safeParse({ ...stored, addedLater: 1 }).success).toBe(true);
    expect(
      UserSettingsResponseSchema.safeParse({ ...stored, settings: { ...stored.settings, theme: "sepia" } })
        .success,
    ).toBe(false);
  });
});
