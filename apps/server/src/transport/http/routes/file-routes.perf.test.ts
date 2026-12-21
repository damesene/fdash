import { join } from "node:path";
import {
  AllowAllAccessPolicy,
  LocalRootRegistry,
  SingleUserIdentityProvider,
  SystemClock,
} from "@fdash/adapters-node";
import {
  InMemoryBookmarkRepository,
  InMemoryTabSetRepository,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash/application/testing";
import { DirectoryListingSchema, encodeQuery } from "@fdash/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCore } from "../../../core/bootstrap.ts";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { persistentEmptyFiles } from "../../../test-support/temp-dir.ts";
import { createHttpServer } from "../create-http-server.ts";

// A timing test: it runs in the serial perf run (vitest.perf.config.ts), after the other tests,
// so the machine is not shared with parallel test files while it measures (review M2-24).

describe("listing performance (brief section 16, M1 acceptance)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    // A read-only root over the fixtures folder: the 10,000 files are built once and reused.
    const media = join(
      persistentEmptyFiles("listing-10000", 10_000, (index) => `file-${index}.txt`),
      "..",
    );
    const core = createCore({
      roots: new LocalRootRegistry([{ id: "media", path: media, writable: false }]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock: new SystemClock(),
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      userData: new InMemoryUserDataStore([]),
      ...jobTestDeps(new SystemClock()),
    });
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [media] });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("lists 10,000 entries through HTTP in under 500 ms (median of 5 runs)", async () => {
    const path = encodeQuery({ path: "/media/listing-10000" }).slice("?path=".length);
    const timings: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const started = performance.now();
      const response = await app.inject({ method: "GET", url: `/api/v1/fs/list?path=${path}` });
      timings.push(performance.now() - started);
      expect(DirectoryListingSchema.parse(response.json()).entries).toHaveLength(10_000);
    }
    const median = [...timings].sort((a, b) => a - b)[2] ?? Number.POSITIVE_INFINITY;
    expect(median, `timings ${timings.map((ms) => ms.toFixed(0)).join(", ")} ms`).toBeLessThan(500);
  });
});
