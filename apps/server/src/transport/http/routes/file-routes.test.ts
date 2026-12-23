import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AllowAllAccessPolicy,
  LocalRootRegistry,
  SingleUserIdentityProvider,
  SystemClock,
} from "@fdash-app/adapters-node";
import {
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash-app/application/testing";
import {
  CSRF_HEADER,
  DirectoryListingSchema,
  EntrySchema,
  encodeQuery,
  RootSchema,
} from "@fdash-app/contracts";
import { createCore } from "@fdash-app/core-api";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { POSIX_NAMES, SYMLINKS } from "../../../test-support/platform.ts";
import { createTempDir, type TempDir } from "../../../test-support/temp-dir.ts";
import { createHttpServer } from "../create-http-server.ts";

// Real directories on disk, under <repo>/.test-tmp (never the memory-backed /tmp).

/** A name to escape in URLs, and one that is not UTF-8; on Windows the nearest names it can store. */
const PERCENT_NAME = POSIX_NAMES ? "colon: 100%.txt" : "colon 100%.txt";
const BYTES_NAME = POSIX_NAMES ? Buffer.from([0x62, 0xff, 0x2e, 0x74]) : Buffer.from("b_xFF.t");
const BYTES_DISPLAY_NAME = POSIX_NAMES ? "b\\xFF.t" : "b_xFF.t";

describe("file routes over a real root", () => {
  let temp: TempDir;
  let app: FastifyInstance;

  beforeAll(async () => {
    temp = createTempDir("file-routes");
    const media = join(temp.path, "media");
    mkdirSync(join(media, "docs"), { recursive: true });
    mkdirSync(join(temp.path, "outside"));
    writeFileSync(join(temp.path, "outside", "secret.txt"), "secret");
    writeFileSync(join(media, "docs", "a b.txt"), "0123456789");
    writeFileSync(join(media, "docs", "page.html"), "<script>alert(1)</script>");
    writeFileSync(join(media, "docs", ".hidden"), "");
    writeFileSync(join(media, "docs", "empty"), "");
    writeFileSync(join(media, "docs", PERCENT_NAME), "special");
    writeFileSync(Buffer.concat([Buffer.from(join(media, "docs", "/")), BYTES_NAME]), "bytes");
    if (SYMLINKS) symlinkSync(join(temp.path, "outside"), join(media, "escape"));
    const core = createCore({
      roots: new LocalRootRegistry([{ id: "media", path: media, writable: false }]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock: new SystemClock(),
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      ...jobTestDeps(new SystemClock()),
    });
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [media] });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    temp.remove();
  });

  const get = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ method: "GET", url, headers });
  const q = (path: string) => encodeQuery({ path }).slice("?path=".length);

  it("lists a directory, hiding dot files unless asked", async () => {
    const response = await get(`/api/v1/fs/list?path=${q("/media/docs")}`);
    expect(response.statusCode).toBe(200);
    const listing = DirectoryListingSchema.parse(response.json());
    expect(listing.entries.map((entry) => entry.displayName).sort()).toEqual([
      "a b.txt",
      BYTES_DISPLAY_NAME,
      PERCENT_NAME,
      "empty",
      "page.html",
    ]);
    const all = DirectoryListingSchema.parse(
      (await get(`/api/v1/fs/list?path=${q("/media/docs")}&hidden=true`)).json(),
    );
    expect(all.entries).toHaveLength(6);
  });

  it("filters a listing by name before paging (type to filter, API 2.3.0)", async () => {
    const list = async (query: string) => {
      const response = await get(`/api/v1/fs/list?path=${q("/media/docs")}${query}`);
      expect(response.statusCode, query).toBe(200);
      return DirectoryListingSchema.parse(response.json());
    };
    const names = (listing: { readonly entries: readonly { readonly displayName: string }[] }) =>
      listing.entries.map((entry) => entry.displayName).sort();
    // A substring, case and diacritics ignored; with spaces, word starts in order.
    expect(names(await list("&filter=AGE"))).toEqual(["page.html"]);
    expect(names(await list(`&filter=${encodeURIComponent("c 1")}`))).toEqual([PERCENT_NAME]);
    expect(names(await list(`&filter=${encodeURIComponent("t h")}`))).toEqual([]);
    // Names that are not valid UTF-8 match on their display name.
    expect(names(await list("&filter=xff"))).toEqual([BYTES_DISPLAY_NAME]);
    // Hidden entries only with hidden=true; the filter comes with paging options.
    expect(names(await list("&filter=hid"))).toEqual([]);
    expect(names(await list("&filter=hid&hidden=true&limit=1"))).toEqual([".hidden"]);
    const page = await list("&filter=t&limit=2");
    expect(page.complete).toBe(true);
    expect(names(page)).toEqual(["a b.txt", BYTES_DISPLAY_NAME, PERCENT_NAME, "empty", "page.html"]);
    // An empty or too long filter is refused at the boundary.
    for (const bad of ["&filter=", `&filter=${"x".repeat(257)}`]) {
      const response = await get(`/api/v1/fs/list?path=${q("/media/docs")}${bad}`);
      expect(response.statusCode, bad).toBe(400);
    }
  });

  it("answers stat and root lookups with contract-valid bodies", async () => {
    const stat = await get(`/api/v1/fs/stat?path=${q("/media/docs/a b.txt")}`);
    expect(EntrySchema.parse(stat.json())).toMatchObject({ kind: "file", size: 10, displayName: "a b.txt" });
    const root = await get(`/api/v1/root?path=${q("/media/docs")}`);
    expect(RootSchema.parse(root.json()).label).toBe("media");
  });

  it("parses a path text without looking at the disk, also one that does not exist", async () => {
    const missing = await get(`/api/v1/fs/parse?path=${q("/media/gone/a%3Ab")}`);
    expect(missing.statusCode).toBe(200);
    expect(missing.json()).toEqual({ path: { rootId: "media", segments: ["gone", "a:b"] } });
    const mounted = await get(`/api/v1/fs/parse?path=${q("/media/a.zip//acme-zip.zip:/x")}`);
    expect(mounted.json()).toEqual({
      path: {
        rootId: "media",
        mount: { providerId: "acme-zip.zip", source: { rootId: "media", segments: ["a.zip"] } },
        segments: ["x"],
      },
    });
    const invalid = await get(`/api/v1/fs/parse?path=${q("/media/../x")}`);
    expect(invalid.statusCode).toBe(400);
  });

  it("downloads whole files and ranges", async () => {
    const whole = await get(`/api/v1/fs/content?path=${q("/media/docs/a b.txt")}`);
    expect(whole.statusCode).toBe(200);
    expect(whole.body).toBe("0123456789");
    expect(whole.headers["content-disposition"]).toBe(
      `attachment; filename="a b.txt"; filename*=UTF-8''a%20b.txt`,
    );
    expect(whole.headers["accept-ranges"]).toBe("bytes");
    const part = await get(`/api/v1/fs/content?path=${q("/media/docs/a b.txt")}`, { range: "bytes=2-4" });
    expect(part.statusCode).toBe(206);
    expect(part.body).toBe("234");
    expect(part.headers["content-range"]).toBe("bytes 2-4/10");
    const tail = await get(`/api/v1/fs/content?path=${q("/media/docs/a b.txt")}`, { range: "bytes=-3" });
    expect(tail.body).toBe("789");
    const beyond = await get(`/api/v1/fs/content?path=${q("/media/docs/a b.txt")}`, { range: "bytes=20-" });
    expect(beyond.statusCode).toBe(416);
    expect(beyond.headers["content-range"]).toBe("bytes */10");
  });

  it("never serves user HTML as active content in the app origin", async () => {
    const page = await get(`/api/v1/fs/content?path=${q("/media/docs/page.html")}&disposition=inline`);
    expect(page.headers["content-type"]).toBe("application/octet-stream");
    expect(page.headers["content-security-policy"]).toMatch(/^sandbox;/);
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
  });

  it.runIf(SYMLINKS)("refuses symlinks out of the root, telling nothing about their targets", async () => {
    for (const url of [
      `/api/v1/fs/list?path=${q("/media/escape")}`,
      `/api/v1/fs/content?path=${q("/media/escape/secret.txt")}`,
      `/api/v1/fs/stat?path=${q("/media/escape/secret.txt")}`,
    ]) {
      const response = await get(url);
      expect(response.json(), url).toMatchObject({ error: { code: "OUTSIDE_ROOT" } });
      expect(response.body).not.toContain("secret");
      expect(response.body).not.toContain(temp.path);
    }
  });

  it("refuses traversal: dot segments and encoded separators", async () => {
    for (const path of ["/media/../outside", "/media/docs/..", "/media/./docs", "/media/docs/%2e%2e"]) {
      const response = await get(`/api/v1/fs/list?path=${q(path)}`);
      expect(response.statusCode, path).toBe(400);
    }
    // An encoded slash is part of a name, which a POSIX filesystem cannot store.
    const slash = await get(`/api/v1/fs/stat?path=${q("/media/docs%2Fa b.txt")}`);
    expect(slash.json()).toMatchObject({ error: { code: "INVALID_NAME" } });
    // A wrongly encoded query never silently names another file (G42).
    for (const query of ["path=/media/docs/a%FFb", "path=/media/a&path=/media/b", "path=/media/docs/a:b"]) {
      const response = await get(`/api/v1/fs/stat?${query}`);
      expect(response.statusCode, query).toBe(400);
    }
    const plus = await get(`/api/v1/fs/stat?path=/media/docs/a+b.txt`);
    expect(plus.json()).toMatchObject({ error: { code: "NOT_FOUND" } }); // "+" is a plus, not a space
    const unknown = await get(`/api/v1/fs/list?path=${q("/etc")}`);
    expect(unknown.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  });

  it("rejects mutating requests without the CSRF header or from a foreign origin", async () => {
    const url = `/api/v1/fs/upload?dir=${q("/media/docs")}&name=x.txt`;
    const missing = await app.inject({ method: "PUT", url, payload: "x" });
    expect(missing.statusCode).toBe(403);
    const foreign = await app.inject({
      method: "PUT",
      url,
      payload: "x",
      headers: { [CSRF_HEADER]: "1", origin: "https://evil.example", host: "fdash.local" },
    });
    expect(foreign.statusCode).toBe(403);
  });

  it("serves a name with a percent sign through its text form", async () => {
    const text = PERCENT_NAME.replace("%", "%25").replace(":", "%3A");
    expect((await get(`/api/v1/fs/content?path=${q(`/media/docs/${text}`)}`)).body).toBe("special");
  });

  it.runIf(POSIX_NAMES)(
    "serves names with colons, percent signs and invalid UTF-8 through their text form",
    async () => {
      const colon = await get(`/api/v1/fs/content?path=${q("/media/docs/colon%3A 100%25.txt")}`);
      expect(colon.body).toBe("special");
      expect(colon.headers["content-disposition"]).toContain("filename*=UTF-8''colon%3A%20100%25.txt");
      const bytes = await get(`/api/v1/fs/content?path=${q("/media/docs/b%FF.t")}`);
      expect(bytes.body).toBe("bytes");
      expect(bytes.headers["content-disposition"]).toBe(
        `attachment; filename="b_xFF.t"; filename*=UTF-8''b%5CxFF.t`,
      );
      const stat = await get(`/api/v1/fs/stat?path=${q("/media/docs/b%FF.t")}`);
      expect(EntrySchema.parse(stat.json())).toMatchObject({ displayName: "b\\xFF.t", size: 5 });
      const listed = DirectoryListingSchema.parse(
        (await get(`/api/v1/fs/list?path=${q("/media/docs")}`)).json(),
      );
      expect(listed.entries.find((entry) => entry.displayName === "b\\xFF.t")?.path.segments).toEqual([
        "docs",
        { bytes: Buffer.from([0x62, 0xff, 0x2e, 0x74]).toString("base64") },
      ]);
    },
  );

  it("answers HEAD with the headers only, and empty files without a range", async () => {
    const head = await app.inject({
      method: "HEAD",
      url: `/api/v1/fs/content?path=${q("/media/docs/a b.txt")}`,
    });
    expect(head.statusCode).toBe(200);
    expect(head.headers["content-length"]).toBe("10");
    expect(head.body).toBe("");
    const empty = await get(`/api/v1/fs/content?path=${q("/media/docs/empty")}`, { range: "bytes=-5" });
    expect(empty.statusCode).toBe(416);
    expect(empty.headers["content-range"]).toBe("bytes */0");
    expect(empty.headers["accept-ranges"]).toBe("bytes");
  });

  it("checks CSRF on percent-encoded API paths too", async () => {
    const response = await app.inject({ method: "PUT", url: "/%61pi/v1/fs/upload", payload: "x" });
    expect(response.statusCode).toBe(403);
  });
});
