import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  API_PREFIX,
  DirectoryListingSchema,
  encodeQuery,
  formatPathText,
  RootSchema,
} from "@fdash-app/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { askParts, listingItems, wholeListing } from "../harness/listing-parts.ts";
import { change, inMedia, refusal } from "../harness/requests.ts";

describe("a listing in parts", { timeout: 60_000 }, () => {
  const core = useTestedCore({ plugins: true });
  const inPieces = async (path: string, more?: Readonly<Record<string, string>>) =>
    wholeListing(await listingItems(await askParts(core(), path, more)));
  const inOne = async (path: string, more: Readonly<Record<string, string>> = {}) => {
    const response = await core().request(`/fs/list${encodeQuery({ path, ...more })}`);
    return DirectoryListingSchema.parse(await response.json());
  };

  beforeAll(async () => {
    const docs = join(core().media, "docs");
    await mkdir(join(docs, "sub", "deeper"), { recursive: true });
    await writeFile(join(docs, process.platform === "win32" ? "a b.txt" : "a:b.txt"), "0123456789");
    await writeFile(join(docs, "Žluťoučký 🐎.md"), "horse");
    await writeFile(join(docs, ".hidden"), "");
    if (process.platform !== "win32") {
      await symlink("sub", join(docs, "inside"));
      await symlink("/nowhere", join(docs, "outside"));
      await writeFile(Buffer.concat([Buffer.from(`${docs}/f`), Buffer.from([0xff])]), "");
    }
    await mkdir(join(core().media, "empty"));
    const many = join(core().media, "many");
    await mkdir(many);
    const names = Array.from({ length: 10_000 }, (_, index) => `file-${index}`);
    while (names.length > 0)
      await Promise.all(names.splice(0, 200).map((name) => writeFile(join(many, name), name)));
  });

  it("has the entries of the listing in one piece", async () => {
    for (const path of ["/media/docs", "/media/many", "/media/empty", "/media"])
      for (const more of [{}, { hidden: "true" }]) {
        const { path: folder, entries } = await inPieces(path, more);
        const listing = await inOne(path, more);
        expect(folder).toEqual(listing.path);
        expect(entries, path).toEqual(listing.entries);
      }
  });

  it("comes in several parts when the folder is large", async () => {
    const { parts, entries } = await inPieces("/media/many");
    expect(entries).toHaveLength(10_000);
    expect(parts).toBeGreaterThan(1);
  });

  it("is answered as unchanged until something in the folder changes", async () => {
    const folder = join(core().media, "docs");
    const { tag } = await inPieces("/media/docs", { hidden: "true" });
    const again = { hidden: "true", known: tag };
    expect(await listingItems(await askParts(core(), "/media/docs", again))).toEqual([{ type: "same", tag }]);
    // Without the hidden entries it is another listing.
    expect((await inPieces("/media/docs", { known: tag })).tag).not.toBe(tag);
    await writeFile(join(folder, "new.txt"), "new");
    const changed = await inPieces("/media/docs", again);
    expect(changed.tag).not.toBe(tag);
    expect(changed.entries.map((entry) => entry.displayName)).toContain("new.txt");
    await rm(join(folder, "new.txt"));
  });

  it("lists what a plugin opens like a folder", async () => {
    await writeFile(join(core().media, "a.arc"), JSON.stringify({ "x.txt": "inside x", "y.txt": "why" }));
    const opened = await change(core(), "POST", "/mounts", { source: inMedia("a.arc") });
    const root = RootSchema.parse(((await opened.json()) as { root: unknown }).root);
    const path = formatPathText(root.path);
    expect((await inPieces(path)).entries).toEqual((await inOne(path)).entries);
  });

  it("is refused like the listing in one piece", async () => {
    await refusal(await askParts(core(), "/etc"), 404, "NOT_FOUND");
    await refusal(await askParts(core(), "/media/none"), 404, "NOT_FOUND");
    await refusal(await askParts(core(), "/media/docs/.hidden"), 409, "NOT_A_DIRECTORY");
    await refusal(await askParts(core(), "/media", { known: "no tag" }), 400, "VALIDATION_ERROR");
  });

  it("is compressed for clients that take it, as every JSON is, and files never are", async () => {
    const raw = async (path: string, query: Readonly<Record<string, string>>, encoding: string) => {
      const { hostname, port } = new URL(core().origin);
      return new Promise<{ readonly encoding: string | undefined; readonly body: Buffer }>(
        (resolve, reject) => {
          const target = `${API_PREFIX}${path}${encodeQuery(query)}`;
          const headers = { "accept-encoding": encoding };
          const sent = request({ hostname, port, path: target, headers, agent: false }, (answer) => {
            const chunks: Buffer[] = [];
            answer.on("data", (chunk: Buffer) => chunks.push(chunk));
            answer.on("error", reject);
            answer.on("end", () =>
              resolve({ encoding: answer.headers["content-encoding"], body: Buffer.concat(chunks) }),
            );
          });
          sent.on("error", reject);
          sent.end();
        },
      );
    };
    for (const route of ["/fs/list", "/fs/list/parts"]) {
      const plain = await raw(route, { path: "/media/many" }, "identity");
      const packed = await raw(route, { path: "/media/many" }, "gzip");
      expect([plain.encoding, packed.encoding]).toEqual([undefined, "gzip"]);
      expect(gunzipSync(packed.body).equals(plain.body)).toBe(true);
      expect(packed.body.length).toBeLessThan(plain.body.length / 3);
    }
    await writeFile(join(core().media, "large.json"), JSON.stringify(Array(5_000).fill("text")));
    const file = await raw("/fs/content", { path: "/media/large.json" }, "gzip");
    expect(file.encoding).toBeUndefined();
  });
});
