import { testPath as p } from "@fdash-app/application/testing";
import { domainError, entryNameFromBytes, type ProviderId, unwrap, VfsPath } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { fromRuntimeAction } from "./runtime-actions.ts";
import {
  fromRuntimeError,
  fromRuntimePath,
  fromRuntimeReport,
  toRuntimeError,
  toRuntimePath,
} from "./runtime-mapping.ts";

const byteName = unwrap(entryNameFromBytes(new Uint8Array([0x61, 0xff])));
const text = (val: string) => ({ tag: "text" as const, val });

describe("runtime mapping", () => {
  it("maps paths with mounts and names that are not UTF-8 both ways", () => {
    const zip = unwrap(VfsPath.mountRoot({ source: p("/media/a.zip"), providerId: "zip.zip" as ProviderId }));
    const inner = unwrap(
      VfsPath.mountRoot({ source: zip.child(byteName), providerId: "zip.zip" as ProviderId }),
    );
    const path = inner.child(byteName);
    const runtime = toRuntimePath(path);
    expect(runtime).toEqual({
      rootId: "media",
      mounts: [
        { source: [text("a.zip")], providerId: "zip.zip" },
        { source: [{ tag: "bytes", val: "Yf8=" }], providerId: "zip.zip" },
      ],
      segments: [{ tag: "bytes", val: "Yf8=" }],
    });
    expect(unwrap(fromRuntimePath(runtime)).toString()).toBe(path.toString());
  });

  it("refuses names a path must not have", () => {
    for (const val of ["..", ".", "", "a\u0000b"]) {
      expect(fromRuntimePath({ rootId: "media", mounts: [], segments: [text(val)] }).ok).toBe(false);
    }
    expect(fromRuntimePath({ rootId: "Not Root", mounts: [], segments: [] }).ok).toBe(false);
  });

  it("maps a proposed plan to operations of the proposing plugin", () => {
    const action = fromRuntimeAction(
      {
        tag: "submitPlan",
        val: {
          title: "Organize",
          conflictPolicy: "rename",
          operations: [
            { tag: "mkdir", val: { path: { rootId: "media", mounts: [], segments: [text("new")] } } },
            {
              tag: "writeFile",
              val: { path: { rootId: "media", mounts: [], segments: [text("a.nfo")] }, content: text("hi") },
            },
            {
              tag: "pluginOperation",
              val: { operationId: "pack", input: { level: 9 }, inputs: [], declaredOutputs: [] },
            },
          ],
        },
      },
      "organizer",
    );
    const value = unwrap(action);
    if (value.type !== "submitPlan") throw new Error("expected a plan");
    expect(value.plan.operations[0]).toEqual({ type: "mkdir", path: p("/media/new") });
    expect(value.plan.operations[1]).toMatchObject({
      type: "writeFile",
      content: new Uint8Array([104, 105]),
    });
    expect(value.plan.operations[2]).toMatchObject({
      type: "pluginOperation",
      pluginId: "organizer",
      operationId: "pack",
    });
    const invalid = fromRuntimeAction(
      { tag: "openPath", val: { rootId: "media", mounts: [], segments: [text("..")] } },
      "x",
    );
    expect(invalid.ok ? undefined : invalid.error.code).toBe("PLUGIN_ERROR");
  });

  it("maps a plan template: inputs as paths, outputs as names below the folder chosen at Start", () => {
    const zip = { rootId: "media", mounts: [], segments: [text("in"), text("a.zip")] };
    const value = unwrap(
      fromRuntimeAction(
        {
          tag: "createDraft",
          val: {
            title: "Unpack a.zip",
            conflictPolicy: "skip",
            operations: [
              {
                operationId: "unpack",
                input: null,
                inputs: [zip],
                declaredOutputs: [{ segments: [text("a")] }, { segments: [] }],
              },
            ],
          },
        },
        "archive-zip",
      ),
    );
    expect(value).toEqual({
      type: "createDraft",
      template: {
        title: "Unpack a.zip",
        conflictPolicy: "skip",
        operations: [
          {
            operationId: "unpack",
            input: null,
            inputs: [p("/media/in/a.zip")],
            declaredOutputs: [["a"], []],
          },
        ],
      },
    });
    const badName = fromRuntimeAction(
      {
        tag: "createDraft",
        val: {
          title: "x",
          conflictPolicy: "skip",
          operations: [
            {
              operationId: "unpack",
              input: null,
              inputs: [zip],
              declaredOutputs: [{ segments: [text("..")] }],
            },
          ],
        },
      },
      "archive-zip",
    );
    expect(badName.ok ? undefined : badName.error.code).toBe("PLUGIN_ERROR");
  });

  it("keeps report cells of the declared columns and refuses nested cells", () => {
    const columns = [{ id: "name", title: "Name", kind: "text" as const }];
    expect(unwrap(fromRuntimeReport({ columns, rows: [{ name: "a", extra: 1 }] }, "p"))).toEqual({
      columns,
      rows: [{ name: "a" }],
    });
    expect(fromRuntimeReport({ columns, rows: [{ name: { deep: 1 } }] }, "p").ok).toBe(false);
    expect(fromRuntimeReport({ columns, rows: "nope" }, "p").ok).toBe(false);
  });

  it("maps errors both ways", () => {
    expect(toRuntimeError(domainError("NOT_FOUND", "gone"))).toEqual({ code: "notFound", message: "gone" });
    expect(toRuntimeError(domainError("NO_SPACE", "full")).code).toBe("pluginError");
    expect(fromRuntimeError({ code: "timeout", message: "slow" }, "p")).toEqual(
      domainError("PLUGIN_ERROR", "slow", { pluginId: "p", reason: "timeout" }),
    );
    expect(fromRuntimeError({ code: "cancelled", message: "stop" }, "p").code).toBe("CANCELLED");
  });
});
