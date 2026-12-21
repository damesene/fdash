import { AllowAllAccessPolicy, SingleUserIdentityProvider } from "@fdash/adapters-node";
import {
  FakeClock,
  InMemoryBookmarkRepository,
  InMemoryRootRegistry,
  InMemoryTabSetRepository,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  InMemoryVfs,
  RecordingLogger,
} from "@fdash/application/testing";
import { DirectoryListingSchema, encodeQuery } from "@fdash/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCore } from "../../../core/bootstrap.ts";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createHttpServer } from "../create-http-server.ts";

/**
 * `GET /fs/list?filter=` over a provider that pages (5,000 entries in pages of 500): the filter is
 * applied before paging, so a filtered page holds the matches of several provider pages and the
 * client following `cursor` gets every match once.
 */
describe("listing filter over a paged provider", () => {
  let app: FastifyInstance;
  const names = Array.from({ length: 5000 }, (_, index) => `file-${String(index).padStart(4, "0")}.txt`);

  beforeAll(async () => {
    const clock = new FakeClock();
    const big = new InMemoryVfs({ rootId: "big" as never, clock, pageSize: 500 });
    for (const name of names) big.seedFile(`/many/${name}`, "x");
    big.seedFile("/many/MyFolder.txt", "x").seedFile("/many/my-folder.txt", "x");
    const core = createCore({
      roots: new InMemoryRootRegistry([big]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock,
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      userData: new InMemoryUserDataStore([]),
      ...jobTestDeps(clock),
    });
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [] });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const path = encodeQuery({ path: "/big/many" }).slice("?path=".length);

  async function allPages(query: string): Promise<{ readonly names: string[]; readonly pages: number }> {
    const found: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      const next = cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`;
      const response = await app.inject({
        method: "GET",
        url: `/api/v1/fs/list?path=${path}${query}${next}`,
      });
      expect(response.statusCode).toBe(200);
      const page = DirectoryListingSchema.parse(response.json());
      pages += 1;
      found.push(...page.entries.map((entry) => entry.displayName));
      if (page.complete) return { names: found, pages };
      cursor = page.cursor;
    }
  }

  it("pages the unfiltered listing as the provider does", async () => {
    const all = await allPages("");
    expect(all.names).toHaveLength(5002);
    expect(all.pages).toBe(11);
  });

  it("filters before paging: each page holds at least `limit` matches, every match once", async () => {
    const filtered = await allPages(`&filter=${encodeURIComponent("-49")}&limit=40`);
    const expected = names.filter((name) => name.includes("-49"));
    expect(filtered.names).toEqual(expected);
    // The 100 matches are in the tenth provider page of 500: the first request reads ten pages and
    // returns them all (at least 40), the second reads the last page and ends the listing.
    expect(filtered.pages).toBe(2);
    const words = await allPages(`&filter=${encodeURIComponent("m f")}&limit=1`);
    expect(words.names.sort()).toEqual(["MyFolder.txt", "my-folder.txt"]);
  });
});
