import { lstat, readdir } from "node:fs/promises";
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
import { DirectoryListingSchema, encodeQuery } from "@fdash-app/contracts";
import { createCore } from "@fdash-app/core-api";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { persistentEmptyFiles } from "../../../test-support/temp-dir.ts";
import { createHttpServer } from "../create-http-server.ts";

/**
 * Allowed time of the 100,000-entry listing through HTTP (list, DTOs, response validation, JSON)
 * relative to plain readdir and lstat, measured in the same run: 2.1 times on the dev machine
 * (1.7 s against 0.8 s, docs/progress/m6-performance.md).
 */
const MAX_LISTING_SLOWDOWN = 4;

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

/** Median of `runs` timings of `task`, in milliseconds. */
async function medianMs(runs: number, task: () => Promise<void>): Promise<number> {
  const timings: number[] = [];
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now();
    await task();
    timings.push(performance.now() - started);
  }
  return [...timings].sort((a, b) => a - b)[Math.floor(runs / 2)] ?? Number.POSITIVE_INFINITY;
}

describe("listing performance of a 100,000-entry folder (m6-plan item 12)", () => {
  let app: FastifyInstance;
  let folder: string;

  beforeAll(async () => {
    folder = persistentEmptyFiles("listing-100000", 100_000, (index) => `file-${index}.txt`);
    const media = join(folder, "..");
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
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it(`lists it through HTTP within ${MAX_LISTING_SLOWDOWN}x of reading the folder with plain Node`, async () => {
    // The baseline, measured on the same machine in the same run so the limit holds on slow CI
    // runners: what the listing cannot avoid, a readdir and an lstat per entry (64 at a time).
    const bare = await medianMs(3, async () => {
      const names = await readdir(folder);
      let next = 0;
      const worker = async () => {
        while (next < names.length) {
          const name = names[next] ?? "";
          next += 1;
          await lstat(join(folder, name));
        }
      };
      await Promise.all(Array.from({ length: 64 }, worker));
    });
    const path = encodeQuery({ path: "/media/listing-100000" }).slice("?path=".length);
    const http = await medianMs(3, async () => {
      const response = await app.inject({ method: "GET", url: `/api/v1/fs/list?path=${path}` });
      expect(DirectoryListingSchema.parse(response.json()).entries).toHaveLength(100_000);
    });
    expect(http, `HTTP ${http.toFixed(0)} ms, plain readdir and lstat ${bare.toFixed(0)} ms`).toBeLessThan(
      MAX_LISTING_SLOWDOWN * bare,
    );
  }, 120_000);
});
