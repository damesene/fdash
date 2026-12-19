import { describe, expect, it } from "vitest";
import { RootIdSchema, VfsPathStringSchema } from "./common.ts";
import { RootSchema } from "./entries.ts";
import { routes } from "./http/routes.ts";
import {
  SupervisorToWorkerSchema,
  WORKER_PROTOCOL_VERSION,
  WorkerToSupervisorSchema,
} from "./ipc/worker-protocol.ts";
import { OperationSchema } from "./plans.ts";
import { FRAME_PROTOCOL_VERSION, FrameToHostSchema, HostToFrameSchema } from "./plugins/frame-protocol.ts";
import { PluginManifestSchema } from "./plugins/manifest.ts";
import { WsClientMessageSchema, WsServerMessageSchema } from "./ws.ts";

const mountId = "media:/a.zip//acme-zip.zip";

describe("mounted roots on the wire", () => {
  it("accepts configured and mounted root ids and paths inside nested mounts", () => {
    expect(RootIdSchema.safeParse("media").success).toBe(true);
    expect(RootIdSchema.safeParse(mountId).success).toBe(true);
    expect(RootIdSchema.safeParse(`${mountId}:/b.tar//acme-tar.tar`).success).toBe(true);
    expect(RootIdSchema.safeParse("media:/a.zip").success).toBe(false);
    expect(RootIdSchema.safeParse("media:/a.zip//zip").success).toBe(false);
    expect(VfsPathStringSchema.safeParse(`${mountId}:/dir/file`).success).toBe(true);
  });

  it("describes a mounted root with its source and provider", () => {
    const root = {
      id: mountId,
      label: "a.zip",
      capabilities: {
        writable: false,
        caseSensitive: true,
        supportsSymlinks: false,
        supportsPosixPermissions: false,
      },
      mount: { source: "media:/a.zip", providerId: "acme-zip.zip" },
    };
    expect(RootSchema.parse(root)).toEqual(root);
    expect(routes.openMount.mutating).toBe(true);
    expect(routes.listMountProviders.mutating || routes.getRoot.mutating).toBe(false);
  });

  it("keeps mounts alive per client and announces forced closing", () => {
    expect(WsClientMessageSchema.safeParse({ type: "mounts.inUse", rootIds: [mountId] }).success).toBe(true);
    expect(
      WsServerMessageSchema.safeParse({
        type: "mounts.closed",
        rootIds: [mountId],
        reason: "pluginUnavailable",
      }).success,
    ).toBe(true);
    expect(
      WsServerMessageSchema.safeParse({ type: "mounts.closed", rootIds: [], reason: "sourceChanged" })
        .success,
    ).toBe(false);
  });
});

describe("plugin operations on the wire", () => {
  const pack = {
    type: "pluginOperation",
    pluginId: "acme-zip",
    operationId: "pack",
    input: { level: 6, comment: null },
    inputs: ["media:/dir"],
    declaredOutputs: ["media:/dir.zip"],
  };

  it("carries JSON input, inputs and at least one declared output", () => {
    expect(OperationSchema.parse(pack)).toEqual(pack);
    expect(OperationSchema.safeParse({ ...pack, declaredOutputs: [] }).success).toBe(false);
    expect(OperationSchema.safeParse({ ...pack, input: { when: new Date(0) } }).success).toBe(false);
  });

  it("lets a plan worker load plugin code, open mounted roots and announce several partial files", () => {
    const start = {
      type: "start",
      protocolVersion: WORKER_PROTOCOL_VERSION,
      heartbeatIntervalMs: 2000,
      job: {
        kind: "plan",
        id: "job-1",
        attempt: 1,
        plan: {
          id: "p1",
          title: "Copy from archive",
          origin: { kind: "core" },
          operations: [{ type: "copy", from: `${mountId}:/x`, to: "media:/x" }],
          conflictPolicy: "ask",
          requiresConfirmation: false,
        },
        roots: [
          { id: "media", capabilities: caps(true), provider: { type: "local", osPath: "/data/media" } },
          {
            id: mountId,
            capabilities: caps(false),
            provider: {
              type: "plugin",
              providerId: "acme-zip.zip",
              pluginId: "acme-zip",
              source: "media:/a.zip",
            },
          },
        ],
        plugins: [
          {
            id: "acme-zip",
            version: "1.0.0",
            directory: "/config/plugins/acme-zip",
            serverEntry: "server.js",
          },
        ],
        completedSteps: [],
        verifyCrossDeviceMoveWithChecksum: false,
      },
    };
    expect(SupervisorToWorkerSchema.safeParse(start).success).toBe(true);
    expect(
      WorkerToSupervisorSchema.safeParse({
        type: "partialFile",
        ref: "0:a",
        path: "media:/out/.fdash-partial-job-1-0-2",
      }).success,
    ).toBe(true);
  });
});

describe("archive plugin manifest", () => {
  const manifest = {
    id: "acme-zip",
    name: "Zip archives",
    version: "1.0.0",
    sdk: "^1.0.0",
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
        { id: "pack", title: "Pack", form: { type: "object", properties: { level: { type: "number" } } } },
        { id: "unpack", title: "Unpack" },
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
  it("initialises a page with theme, app keys and a file, and accepts its calls", () => {
    const init = {
      type: "init",
      protocolVersion: FRAME_PROTOCOL_VERSION,
      pluginId: "acme-zip",
      slot: "viewer",
      theme: { "--fd-color-bg": "#fff" },
      locale: "en",
      appKeys: ["Escape", "F3", "Alt+1"],
      file: { path: "media:/a.zip", name: "a.zip", size: 10 },
    };
    expect(HostToFrameSchema.safeParse(init).success).toBe(true);
    expect(HostToFrameSchema.safeParse({ ...init, theme: { color: "red" } }).success).toBe(false);
    expect(
      FrameToHostSchema.safeParse({
        type: "rpc.call",
        id: 1,
        method: "file.read",
        params: { path: "media:/a.zip" },
      }).success,
    ).toBe(true);
    expect(
      FrameToHostSchema.safeParse({ type: "rpc.call", id: 1, method: "deleteFile", params: {} }).success,
    ).toBe(false);
    expect(
      FrameToHostSchema.safeParse({
        type: "key",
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
