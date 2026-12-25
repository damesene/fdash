import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  API_PREFIX,
  DirectoryListingSchema,
  EntrySchema,
  encodeQuery,
  MeResponseSchema,
  RootSchema,
  routes,
} from "@fdash-app/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { rawRequest, refusal } from "../harness/requests.ts";

describe("files", () => {
  const core = useTestedCore();
  const at = (route: string, path: string, more: Readonly<Record<string, string>> = {}) =>
    `${route}${encodeQuery({ path, ...more })}`;
  const list = async (path: string, more?: Readonly<Record<string, string>>) => {
    const response = await core().request(at("/fs/list", path, more));
    expect(response.status, path).toBe(200);
    return DirectoryListingSchema.parse(await response.json());
  };
  const names = async (more?: Readonly<Record<string, string>>) =>
    (await list("/media/docs", more)).entries.map((entry) => entry.displayName).sort();

  beforeAll(async () => {
    const docs = join(core().media, "docs");
    await mkdir(join(docs, "sub"), { recursive: true });
    await writeFile(join(docs, "a b.txt"), "0123456789");
    await writeFile(join(docs, "100% c.txt"), "special");
    await writeFile(join(docs, "Žluťoučký.md"), "horse");
    await writeFile(join(docs, "empty"), "");
    await writeFile(join(docs, "page.html"), "<script>alert(1)</script>");
    await writeFile(join(docs, ".hidden"), "");
  });

  it("answers the roots and the root of a path", async () => {
    const roots = await core().request("/roots");
    const { roots: all } = routes.listRoots.response.parse(await roots.json());
    // A server shows no drives, so no root names a volume.
    expect(all.map((root) => [root.label, root.volumeName])).toEqual([["media", undefined]]);
    const root = RootSchema.parse(await (await core().request(at("/root", "/media/docs"))).json());
    expect(root).toMatchObject({ path: { rootId: "media", segments: [] }, capabilities: { writable: true } });
  });

  it("tells who the caller is and how large an upload may be", async () => {
    const me = MeResponseSchema.parse(await (await core().request("/me")).json());
    expect(me.id).toBe("owner");
    expect(me.limits.maxUploadFileBytes).toBeGreaterThan(0);
  });

  it("lists a folder, hidden files only when asked", async () => {
    const shown = ["100% c.txt", "a b.txt", "empty", "page.html", "sub", "Žluťoučký.md"];
    expect(await names()).toEqual(shown.sort());
    expect(await names({ hidden: "true" })).toEqual([".hidden", ...shown].sort());
  });

  it("lists the names that match a filter", async () => {
    expect(await names({ filter: "AGE" })).toEqual(["page.html"]);
    expect(await names({ filter: "zlut" })).toEqual(["Žluťoučký.md"]);
    expect(await names({ filter: "a b" })).toEqual(["a b.txt"]);
    expect(await names({ filter: "hid" })).toEqual([]);
    expect(await names({ filter: "hid", hidden: "true", limit: "1" })).toEqual([".hidden"]);
    for (const filter of ["", "x".repeat(257)]) {
      const response = await core().request(`/fs/list?path=/media/docs&filter=${filter}`);
      await refusal(response, 400, "VALIDATION_ERROR");
    }
  });

  it("answers what an entry is", async () => {
    const stat = async (path: string) =>
      EntrySchema.parse(await (await core().request(at("/fs/stat", path))).json());
    expect(await stat("/media/docs/a b.txt")).toMatchObject({
      kind: "file",
      size: 10,
      displayName: "a b.txt",
    });
    expect(await stat("/media/docs")).toMatchObject({ kind: "directory" });
  });

  it("reads the text form of a path, also of one that does not exist", async () => {
    const parse = async (path: string) => (await core().request(at("/fs/parse", path))).json();
    expect(await parse("/media/gone/a%3Ab")).toEqual({
      path: { rootId: "media", segments: ["gone", "a:b"] },
    });
    expect(await parse("/media/a.zip//acme-zip.zip:/x")).toEqual({
      path: {
        rootId: "media",
        mount: { providerId: "acme-zip.zip", source: { rootId: "media", segments: ["a.zip"] } },
        segments: ["x"],
      },
    });
  });

  it("never leaves the roots", async () => {
    for (const path of ["/media/../x", "/media/docs/..", "/media/./docs", "/media/docs/%2e%2e"]) {
      const response = await core().request(at("/fs/list", path));
      expect(response.status, path).toBe(400);
    }
    const slash = await core().request(at("/fs/stat", "/media/docs%2Fa b.txt"));
    await refusal(slash, 400, "INVALID_NAME");
    await refusal(await core().request(at("/fs/list", "/etc")), 404, "NOT_FOUND");
    await refusal(await core().request(at("/fs/stat", "/media/docs/none")), 404, "NOT_FOUND");
    await refusal(await core().request(at("/fs/list", "/media/docs/empty")), 409, "NOT_A_DIRECTORY");
  });

  it("never takes a wrongly encoded query for another file", async () => {
    for (const query of ["path=/media/docs/a%FFb", "path=/media/a&path=/media/b", "path=/media/docs/a:b"]) {
      expect((await core().request(`/fs/stat?${query}`)).status, query).toBe(400);
    }
    // "+" is a plus and not a space.
    await refusal(await core().request("/fs/stat?path=/media/docs/a+b.txt"), 404, "NOT_FOUND");
  });

  describe("content", () => {
    const content = (path: string, headers: Readonly<Record<string, string>> = {}) =>
      core().request(at("/fs/content", path), { headers });

    it("is the whole file as an attachment that runs nothing", async () => {
      const response = await content("/media/docs/a b.txt");
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("0123456789");
      expect(Object.fromEntries(response.headers)).toMatchObject({
        "accept-ranges": "bytes",
        "content-disposition": `attachment; filename="a b.txt"; filename*=UTF-8''a%20b.txt`,
        "content-length": "10",
        "content-security-policy": expect.stringMatching(/^sandbox;/) as string,
        "cross-origin-resource-policy": "same-origin",
        "x-content-type-options": "nosniff",
      });
    });

    it("is one part of the file when a range asks for it", async () => {
      const parts = [
        ["bytes=2-4", "234", "bytes 2-4/10"],
        ["bytes=7-", "789", "bytes 7-9/10"],
        ["bytes=-3", "789", "bytes 7-9/10"],
        ["bytes=8-100", "89", "bytes 8-9/10"],
      ] as const;
      for (const [range, text, contentRange] of parts) {
        const response = await content("/media/docs/a b.txt", { range });
        expect(response.status, range).toBe(206);
        expect(await response.text(), range).toBe(text);
        expect(response.headers.get("content-range"), range).toBe(contentRange);
        expect(response.headers.get("content-length"), range).toBe(String(text.length));
      }
    });

    it("has no part outside of the file", async () => {
      const beyond = await content("/media/docs/a b.txt", { range: "bytes=20-" });
      expect(beyond.status).toBe(416);
      expect(beyond.headers.get("content-range")).toBe("bytes */10");
      const empty = await content("/media/docs/empty", { range: "bytes=-5" });
      expect(empty.status).toBe(416);
      expect(empty.headers.get("content-range")).toBe("bytes */0");
    });

    it("answers HEAD with the headers only", async () => {
      const head = await core().request(at("/fs/content", "/media/docs/a b.txt"), { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.headers.get("content-length")).toBe("10");
      expect(await head.text()).toBe("");
    });

    it("has a type only when it is passive", async () => {
      const type = async (name: string) => {
        const query = { disposition: "inline" };
        const response = await core().request(at("/fs/content", `/media/docs/${name}`, query));
        expect(response.headers.get("content-disposition")).toMatch(/^inline;/);
        await response.arrayBuffer();
        return response.headers.get("content-type");
      };
      expect(await type("a b.txt")).toBe("text/plain; charset=utf-8");
      expect(await type("page.html")).toBe("application/octet-stream");
    });

    it("is found by the text form of a name", async () => {
      expect(await (await content("/media/docs/100%25 c.txt")).text()).toBe("special");
      const accents = await content("/media/docs/Žluťoučký.md");
      expect(accents.headers.get("content-disposition")).toBe(
        `attachment; filename="_lu_ou_k_.md"; filename*=UTF-8''%C5%BDlu%C5%A5ou%C4%8Dk%C3%BD.md`,
      );
      expect(await accents.text()).toBe("horse");
    });

    it("is not there for a folder or a missing file", async () => {
      await refusal(await content("/media/docs/none"), 404, "NOT_FOUND");
      expect((await content("/media/docs/sub")).ok).toBe(false);
    });
  });

  it("does not resolve dot segments in the address itself", async () => {
    const answer = await rawRequest(core(), "GET", `${API_PREFIX}/fs/../health`);
    expect(answer.status).toBe(404);
  });
});
