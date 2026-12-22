import { describe, expect, it } from "vitest";
import { pluginRuntime as rt } from "../index.ts";
import { pathDto } from "../test-paths.ts";
import {
  PLUGIN_RPC_ERRORS,
  PluginRpcFailureSchema,
  PluginRpcMessageSchema,
  PluginRpcRequestSchema,
  PluginRpcStreamParamsSchema,
} from "./runtime-envelope.ts";
import { fromRuntimePath, toRuntimePath } from "./runtime-paths.ts";

/** The generated plugin runtime interface (ADR-0023) as the JSON-RPC transport uses it. */

const MEDIA: rt.VfsPath = { rootId: "media", mounts: [], segments: [{ tag: "text", val: "Movies" }] };

describe("plugin runtime JSON form", () => {
  it("reads records with absent options, variants as { tag, val } and json values", () => {
    const action = {
      tag: "submitPlan",
      val: {
        title: "Organize",
        conflictPolicy: "overwriteIfNewer",
        operations: [
          { tag: "mkdir", val: { path: MEDIA } },
          { tag: "writeFile", val: { path: MEDIA, content: { tag: "text", val: "<movie/>" } } },
          {
            tag: "pluginOperation",
            val: { operationId: "pack", input: { level: 9 }, inputs: [MEDIA], declaredOutputs: [MEDIA] },
          },
        ],
      },
    };
    expect(rt.ActionSchema.parse(action)).toEqual(action);
    expect(rt.ActionSchema.parse({ tag: "none" })).toEqual({ tag: "none" });
    expect(rt.ActionSchema.safeParse({ tag: "submit-plan", val: action.val }).success).toBe(false);
  });

  it("keeps integers in range: u32 non-negative, 64-bit within the safe integers", () => {
    expect(rt.CallIdSchema.safeParse(-1).success).toBe(false);
    expect(rt.CallIdSchema.safeParse(4_294_967_296).success).toBe(false);
    const entry = { name: { tag: "text", val: "a" }, kind: "file", size: 2 ** 40, mtimeMs: -5 };
    expect(rt.EntrySchema.parse(entry)).toEqual(entry);
    expect(rt.EntrySchema.safeParse({ ...entry, size: 2 ** 60 }).success).toBe(false);
    expect(rt.EntrySchema.safeParse({ ...entry, size: 1.5 }).success).toBe(false);
  });

  it("has no inline bytes: streams are ids", () => {
    const response = { status: 200, headers: [{ name: "content-type", value: "text/plain" }], body: 7 };
    expect(rt.HttpResponseSchema.parse(response)).toEqual(response);
    expect(rt.HttpResponseSchema.safeParse({ ...response, body: "aGk=" }).success).toBe(false);
  });
});

describe("plugin runtime methods", () => {
  it("cover brief 8: activation, commands, tasks, VFS providers, operations, KV, events, logging", () => {
    expect(Object.keys(rt.GUEST_METHODS)).toEqual(
      expect.arrayContaining(["lifecycle.hello", "lifecycle.activate", "commands.invoke", "columns.compute"]),
    );
    expect(Object.keys(rt.GUEST_METHODS)).toEqual(
      expect.arrayContaining([
        "tasks.run",
        "vfs.open",
        "vfs.listDir",
        "vfs.read",
        "vfs.close",
        "operations.run",
      ]),
    );
    expect(Object.keys(rt.HOST_METHODS)).toEqual(
      expect.arrayContaining([
        "kv.get",
        "kv.set",
        "kv.delete",
        "kv.list",
        "log.write",
        "source.read",
        "job.ask",
      ]),
    );
    expect(Object.keys(rt.HOST_METHODS)).toEqual(
      expect.arrayContaining(["files.read", "outputs.begin", "http.fetch"]),
    );
  });

  it("never carry the local bytes interface as messages", () => {
    expect(Object.keys(rt.HOST_METHODS).filter((name) => name.startsWith("bytes."))).toEqual([]);
  });

  it("list their parameters in the order of the params schema", () => {
    for (const [name, method] of Object.entries({ ...rt.HOST_METHODS, ...rt.GUEST_METHODS })) {
      expect(Object.keys(method.paramsSchema.shape), name).toEqual([...method.params]);
      expect(name).toBe(`${method.interface}.${method.func}`);
    }
  });

  it("make one-way functions notifications and `_` a null result", () => {
    expect(rt.HOST_METHODS["log.write"].resultSchema).toBeNull();
    expect(rt.HOST_METHODS["job.progress"].resultSchema).toBeNull();
    expect(rt.GUEST_METHODS["events.deliver"].resultSchema).toBeNull();
    expect(rt.GUEST_METHODS["vfs.close"].resultSchema.parse(null)).toBeNull();
    expect(rt.HOST_METHODS["kv.get"].resultSchema.parse(null)).toBeNull();
  });

  it("accept optional parameters left out", () => {
    const params = { call: 3, scope: "user" };
    expect(rt.HOST_METHODS["kv.list"].paramsSchema.parse(params)).toEqual(params);
  });

  it("carry the interface version for the handshake", () => {
    expect(rt.PLUGIN_RUNTIME_PACKAGE).toBe("fdash:plugin");
    expect(rt.PLUGIN_RUNTIME_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("plugin runtime envelope", () => {
  it("reads requests, notifications, results and failures", () => {
    const request = {
      jsonrpc: "2.0",
      id: 4,
      method: "kv.get",
      params: { call: 1, scope: "global", key: "k" },
    };
    expect(PluginRpcRequestSchema.parse(request)).toEqual(request);
    const notification = { jsonrpc: "2.0", method: "$/cancel", params: { id: 4 } };
    const success = { jsonrpc: "2.0", id: 4, result: null };
    const pluginError = { code: "notFound", message: "no such key" };
    const failure = {
      jsonrpc: "2.0",
      id: 4,
      error: { code: PLUGIN_RPC_ERRORS.pluginError, message: "x", data: pluginError },
    };
    for (const message of [request, notification, success, failure]) {
      expect(PluginRpcMessageSchema.parse(message)).toEqual(message);
    }
    expect(rt.PluginErrorSchema.parse(PluginRpcFailureSchema.parse(failure).error.data)).toEqual(pluginError);
    expect(PluginRpcMessageSchema.safeParse({ jsonrpc: "2.0", id: 1 }).success).toBe(false);
    expect(PluginRpcStreamParamsSchema.parse({ call: 1, stream: 9 })).toEqual({ call: 1, stream: 9 });
  });
});

describe("runtime paths", () => {
  it.each([
    "/media",
    "/media/Movies/a b",
    "/media/a.zip//acme-zip.zip:/dir/x",
    "/media/a.zip//acme-zip.zip:/b.tar//acme-tar.tar:/x",
    "/media/a.zip//acme-zip.zip:",
  ])("convert %s losslessly between the core wire form and the WIT form", (text) => {
    const dto = pathDto(text);
    expect(fromRuntimePath(toRuntimePath(dto))).toEqual(dto);
  });

  it("flatten nested mounts into steps and keep byte names", () => {
    const dto = {
      ...pathDto("/media/a.zip//acme-zip.zip:/b.tar//acme-tar.tar:/x"),
      segments: [{ bytes: "/w==" }],
    };
    expect(toRuntimePath(dto)).toEqual({
      rootId: "media",
      mounts: [
        { source: [{ tag: "text", val: "a.zip" }], providerId: "acme-zip.zip" },
        { source: [{ tag: "text", val: "b.tar" }], providerId: "acme-tar.tar" },
      ],
      segments: [{ tag: "bytes", val: "/w==" }],
    });
    expect(rt.VfsPathSchema.parse(toRuntimePath(dto))).toEqual(toRuntimePath(dto));
  });
});
