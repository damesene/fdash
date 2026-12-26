import { describe, expect, it } from "vitest";
import { RootIdSchema, VfsPathSchema } from "./common.ts";
import { RootSchema } from "./entries.ts";
import { routes } from "./http/routes.ts";
import {
  SupervisorToWorkerSchema,
  WORKER_PROTOCOL_VERSION,
  WorkerToSupervisorSchema,
} from "./ipc/worker-protocol.ts";
import { OperationSchema } from "./plans.ts";
import {
  FRAME_PROTOCOL_VERSION,
  FRAME_RPC,
  FrameToHostSchema,
  HostToFrameSchema,
  parseFrameRpcParams,
} from "./plugins/frame-protocol.ts";
import { KeyChordSchema, PluginManifestSchema } from "./plugins/manifest.ts";
import { pathDto } from "./test-paths.ts";
import { WsClientMessageSchema, WsServerMessageSchema } from "./ws.ts";

const mountRoot = pathDto("/media/a.zip//acme-zip.zip:/");

describe("mounted roots on the wire", () => {
  it("carries paths inside nested mounts as structure", () => {
    const nested = pathDto("/media/a.zip//acme-zip.zip:/b.tar//acme-tar.tar:/dir/file");
    expect(nested.rootId).toBe("media");
    expect(nested.mount?.source.mount?.source.segments).toEqual(["a.zip"]);
    expect(VfsPathSchema.parse(nested)).toEqual(nested);
    expect(RootIdSchema.safeParse("/media/a.zip//acme-zip.zip").success).toBe(false);
  });

  it("describes a mounted root by its root directory, which names source and provider", () => {
    const root = {
      path: mountRoot,
      label: "a.zip",
      capabilities: {
        writable: false,
        caseSensitive: true,
        supportsSymlinks: false,
        supportsPosixPermissions: false,
      },
    };
    expect(RootSchema.parse(root)).toEqual(root);
    expect(routes.openMount.mutating).toBe(true);
    expect(routes.listMountProviders.mutating || routes.getRoot.mutating).toBe(false);
  });

  it("keeps mounts alive per client and announces forced closing", () => {
    expect(WsClientMessageSchema.safeParse({ type: "mounts.inUse", paths: [mountRoot] }).success).toBe(true);
    expect(
      WsServerMessageSchema.safeParse({
        seq: 3,
        type: "mounts.closed",
        version: 1,
        payload: { roots: [mountRoot], reason: "pluginUnavailable" },
      }).success,
    ).toBe(true);
    expect(
      WsServerMessageSchema.safeParse({
        seq: 4,
        type: "mounts.closed",
        version: 1,
        payload: { roots: [], reason: "sourceChanged" },
      }).success,
    ).toBe(false);
  });
});

describe("plugin operations on the wire", () => {
  const pack = {
    type: "pluginOperation",
    pluginId: "acme-zip",
    operationId: "pack",
    input: { level: 6, comment: null },
    inputs: [pathDto("/media/dir")],
    declaredOutputs: [pathDto("/media/dir.zip")],
  };

  it("carries JSON input, inputs and at least one declared output", () => {
    expect(OperationSchema.parse(pack)).toEqual(pack);
    expect(OperationSchema.safeParse({ ...pack, declaredOutputs: [] }).success).toBe(false);
    expect(OperationSchema.safeParse({ ...pack, input: { when: new Date(0) } }).success).toBe(false);
  });

  it("gives a plan worker the plugin code for paths inside mounts and lets it announce several partial files", () => {
    const start = {
      type: "start",
      protocolVersion: WORKER_PROTOCOL_VERSION,
      heartbeatIntervalMs: 2000,
      synchronousFileCalls: true,
      job: {
        kind: "plan",
        id: "job-1",
        attempt: 1,
        plan: {
          id: "p1",
          title: "Copy from archive",
          origin: { kind: "core" },
          operations: [
            { type: "copy", from: pathDto("/media/a.zip//acme-zip.zip:/x"), to: pathDto("/media/x") },
          ],
          conflictPolicy: "ask",
          requiresConfirmation: false,
        },
        writeFileStreams: [],
        fileEdits: [],
        roots: [
          { id: "media", capabilities: caps(true), provider: { type: "local", osPath: "/data/media" } },
        ],
        plugins: [
          {
            id: "acme-zip",
            version: "1.0.0",
            directory: "/config/plugins/acme-zip",
            serverEntry: "server.js",
          },
        ],
        recordedSteps: [],
        verifyCrossDeviceMoveWithChecksum: false,
      },
    };
    expect(SupervisorToWorkerSchema.safeParse(start).success).toBe(true);
    // Plugin operation outputs use `stepStarted` partial files (STATUS C-70); the former
    // `partialFile` message is gone from the protocol (OQ-15 A).
    expect(
      WorkerToSupervisorSchema.safeParse({
        type: "partialFile",
        ref: "0:a",
        path: pathDto("/media/out/.fdash-partial-job-1-0-2"),
      }).success,
    ).toBe(false);
  });
});

describe("archive plugin manifest", () => {
  const manifest = {
    id: "acme-zip",
    name: "Zip archives",
    version: "1.0.0",
    api: "^1.0.0",
    entry: { server: "server.js" },
    contributes: {
      vfsProviders: [
        {
          id: "zip",
          label: "Zip",
          extensions: [".zip", ".cbz"],
          signatures: [{ offset: 0, hex: "504b0304" }],
        },
      ],
      operations: [
        {
          id: "pack",
          title: "Pack",
          output: "file",
          form: { type: "object", properties: { level: { type: "number" } } },
        },
        { id: "unpack", title: "Unpack", output: "directory" },
      ],
      commands: [
        {
          id: "acme-zip.pack",
          title: "Pack into zip",
          placements: ["contextMenu", "palette"],
          keys: ["Alt+F5"],
        },
        { id: "acme-zip.unpack", title: "Unpack", placements: ["contextMenu"], keys: ["Alt+F9"] },
      ],
      viewers: [
        {
          id: "acme-zip.info",
          title: "Archive info",
          page: "ui/info.html",
          extensions: [".zip"],
          mobile: true,
        },
      ],
    },
  };

  it("declares providers, operations, recommended keys and iframe pages", () => {
    const parsed = PluginManifestSchema.parse(manifest);
    expect(parsed.contributes.vfsProviders[0]?.signatures[0]?.hex).toBe("504b0304");
    expect(parsed.contributes.commands[0]?.keys).toEqual(["Alt+F5"]);
    for (const chord of ["Ctrl+Alt+F5", "Ctrl+Shift+Meta+K", "F3", "Alt++"]) {
      expect(KeyChordSchema.safeParse(chord).success, chord).toBe(chord !== "Alt++");
    }
    // Only the canonical order, each modifier once, so equal chords are equal strings.
    for (const chord of ["Alt+Ctrl+F5", "Shift+Ctrl+K", "Alt+Alt+F5"]) {
      expect(KeyChordSchema.safeParse(chord).success, chord).toBe(false);
    }
  });

  it("rejects a React web entry, unsafe page paths and malformed detection rules", () => {
    expect(
      PluginManifestSchema.safeParse({ ...manifest, entry: { server: "server.js", web: "web.js" } }).success,
    ).toBe(false);
    const withViewer = (page: string) => ({
      ...manifest,
      contributes: { viewers: [{ id: "v", title: "V", page, mobile: false }] },
    });
    for (const page of ["../x.html", "/abs.html", "ui/page.js"]) {
      expect(PluginManifestSchema.safeParse(withViewer(page)).success, page).toBe(false);
    }
    const withProvider = (provider: object) => ({ ...manifest, contributes: { vfsProviders: [provider] } });
    expect(
      PluginManifestSchema.safeParse(withProvider({ id: "zip", label: "Zip", extensions: ["zip"] })).success,
    ).toBe(false);
    expect(
      PluginManifestSchema.safeParse(
        withProvider({
          id: "zip",
          label: "Zip",
          extensions: [".zip"],
          signatures: [{ offset: 0, hex: "PK" }],
        }),
      ).success,
    ).toBe(false);
  });
});

describe("plugin iframe protocol", () => {
  const TOKEN = "page-token-0123456789abcdef";
  it("initialises a page with theme, app keys and a file, and accepts its calls", () => {
    const init = {
      type: "init",
      protocolVersion: FRAME_PROTOCOL_VERSION,
      token: TOKEN,
      pluginId: "acme-zip",
      slot: "viewer",
      theme: { "--fd-color-bg": "#fff" },
      locale: "en",
      appKeys: ["Escape", "F3", "Alt+1"],
      file: { path: pathDto("/media/a.zip"), displayName: "a.zip", size: 10 },
    };
    expect(HostToFrameSchema.safeParse(init).success).toBe(true);
    expect(HostToFrameSchema.safeParse({ ...init, theme: { color: "red" } }).success).toBe(false);
    // Frame protocol 2 (M5-7): init carries the page's token, at least 22 characters.
    expect(HostToFrameSchema.safeParse({ ...init, token: undefined }).success).toBe(false);
    expect(HostToFrameSchema.safeParse({ ...init, token: "short" }).success).toBe(false);
    expect(
      FrameToHostSchema.safeParse({
        type: "rpc.call",
        token: TOKEN,
        id: 1,
        method: "file.url",
        params: { path: pathDto("/media/a.zip") },
      }).success,
    ).toBe(true);
    expect(
      FrameToHostSchema.safeParse({
        type: "rpc.call",
        id: 1,
        method: "file.url",
        params: { path: pathDto("/media/a.zip") },
      }).success,
    ).toBe(false);
    expect(parseFrameRpcParams("file.url", { path: pathDto("/media/a.zip") })).toEqual({
      path: pathDto("/media/a.zip"),
    });
    expect(parseFrameRpcParams("file.url", { path: pathDto("/media/a.zip"), offset: 0 })).toBeUndefined();
    expect(parseFrameRpcParams("showMessage", { level: "info", text: "" })).toBeUndefined();
    expect(FRAME_RPC["file.url"].result.safeParse({ url: "/p/x", expiresInSeconds: 7200 }).success).toBe(
      false,
    );
    expect(
      FrameToHostSchema.safeParse({ type: "rpc.call", token: TOKEN, id: 1, method: "deleteFile", params: {} })
        .success,
    ).toBe(false);
    expect(
      FrameToHostSchema.safeParse({
        type: "key",
        token: TOKEN,
        code: "Escape",
        ctrl: false,
        alt: false,
        shift: false,
        meta: false,
      }).success,
    ).toBe(true);
  });
});

function caps(writable: boolean) {
  return { writable, caseSensitive: true, supportsSymlinks: false, supportsPosixPermissions: false };
}
