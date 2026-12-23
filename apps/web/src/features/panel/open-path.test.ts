import type { CoreClient } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { resolveTypedPath } from "./open-path.ts";

const media = { rootId: "media", segments: [] };
const movies = { rootId: "media", segments: ["Movies"] };

function fakeCore() {
  const calls: string[] = [];
  const client = {
    getRoot: async ({ query: { path } }: { query: { path: string } }) => {
      calls.push(`root ${path}`);
      return path === "/media"
        ? { ok: true, value: { path: media } }
        : { ok: false, error: { kind: "api", code: "NOT_FOUND", message: "Unknown root" } };
    },
    stat: async ({ query: { path } }: { query: { path: string } }) => {
      calls.push(`stat ${path}`);
      if (path === "/media/Movies") return { ok: true, value: { kind: "directory", path: movies } };
      if (path === "/media/a.txt") return { ok: true, value: { kind: "file", path: movies } };
      if (path.startsWith("/media/gone")) {
        return { ok: false, error: { kind: "api", code: "NOT_FOUND", message: "Not found" } };
      }
      return { ok: false, error: { kind: "api", code: "VALIDATION_ERROR", message: "Bad path" } };
    },
    parsePath: async ({ query: { path } }: { query: { path: string } }) => {
      calls.push(`parse ${path}`);
      const [, rootId = "", ...segments] = path.split("/");
      return { ok: true, value: { path: { rootId, segments } } };
    },
  } as unknown as CoreClient;
  return { client, calls };
}

describe("resolveTypedPath", () => {
  it("opens the roots overview for '/' without asking the core", async () => {
    const { client, calls } = fakeCore();
    expect(await resolveTypedPath(client, " / ")).toEqual({ ok: true, value: { location: null } });
    expect(calls).toEqual([]);
  });

  it("asks for the root of '/media' and stats deeper paths, forgiving a trailing slash", async () => {
    const { client, calls } = fakeCore();
    expect(await resolveTypedPath(client, "/media")).toEqual({ ok: true, value: { location: media } });
    expect(await resolveTypedPath(client, "/media/")).toEqual({ ok: true, value: { location: media } });
    expect(await resolveTypedPath(client, "/media/Movies/")).toEqual({
      ok: true,
      value: { location: movies },
    });
    expect(calls).toEqual(["root /media", "root /media", "stat /media/Movies"]);
  });

  it("keeps the slash of a mount's root and reports a file as no folder", async () => {
    const { client, calls } = fakeCore();
    expect(await resolveTypedPath(client, "/media/a.txt")).toEqual({ ok: true, value: null });
    await resolveTypedPath(client, "/media/a.zip//acme-zip.zip:/");
    expect(calls).toEqual(["stat /media/a.txt", "stat /media/a.zip//acme-zip.zip:/"]);
  });

  it("passes the old 'media:/' form to the core, which rejects it", async () => {
    const { client, calls } = fakeCore();
    const result = await resolveTypedPath(client, "media:/Movies");
    expect(result.ok).toBe(false);
    expect(calls).toEqual(["stat media:/Movies"]);
  });

  it("opens a path that does not exist, parsed by the core, so the tab shows the usual error", async () => {
    const { client, calls } = fakeCore();
    expect(await resolveTypedPath(client, "/media/gone/deeper/")).toEqual({
      ok: true,
      value: { location: { rootId: "media", segments: ["gone", "deeper"] } },
    });
    expect(await resolveTypedPath(client, "/nosuch")).toEqual({
      ok: true,
      value: { location: { rootId: "nosuch", segments: [] } },
    });
    expect(calls).toEqual([
      "stat /media/gone/deeper",
      "parse /media/gone/deeper",
      "root /nosuch",
      "parse /nosuch",
    ]);
  });
});
