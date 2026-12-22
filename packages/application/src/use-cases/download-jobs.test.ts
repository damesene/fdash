import { type JobId, OWNER_IDENTITY, parseUserId, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { JobCoordinator } from "../jobs/job-coordinator.ts";
import { RootResolver } from "../mounts/root-resolver.ts";
import { PluginManager } from "../plugins/plugin-manager.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryUserSettingsRepository } from "../testing/in-memory-settings-repositories.ts";
import { InMemoryUserDataStore } from "../testing/in-memory-user-data-store.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { createUseCases } from "./use-cases.ts";

const ZIP = { label: "Zip archive", extension: ".zip", mime: "application/zip" };

async function setup() {
  const clock = new FakeClock(1000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/photos/a.jpg", "a")
    .seedFile("/photos/b.jpg", "b")
    .seedDir("/photos/trip");
  const roots = new InMemoryRootRegistry([media]);
  const base = jobTestDeps(clock);
  const coordinator = new JobCoordinator({
    jobs: base.jobs,
    pool: new FakeWorkerPool(),
    events: base.events,
    clock,
    logger: new RecordingLogger(),
    limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
  });
  const operations = [
    { id: "pack", title: "Pack", output: "file" as const, download: ZIP },
    { id: "unpack", title: "Unpack", output: "directory" as const },
  ];
  const plugins = new PluginManager({
    discovery: new InMemoryPluginDiscovery([
      discovered(
        testPluginManifest("archive-zip", {
          capabilities: { requires: [], uses: ["operation.download"] },
          contributes: { ...testPluginManifest("archive-zip").contributes, operations },
        }),
      ),
    ]),
    state: new InMemoryPluginStateRepository(),
    events: base.events,
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: ["operation.download"] },
  });
  unwrap(await plugins.load());
  const useCases = createUseCases({
    ...base,
    plugins,
    scheduler: coordinator,
    uploads: coordinator.uploads,
    downloads: coordinator.downloads,
    roots,
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
    access: new FixedAccessPolicy("allow"),
    settings: new InMemoryUserSettingsRepository(),
    userData: new InMemoryUserDataStore([]),
    userDataKeys: [],
  });
  return { useCases, plugins, jobs: base.jobs };
}

describe("creating a download", () => {
  it("labels a queued job with its items and a file named after the folder", async () => {
    const { useCases } = await setup();
    const job = unwrap(
      await useCases.createDownloadJob.execute(OWNER_IDENTITY, {
        sources: [p("/media/photos/a.jpg"), p("/media/photos/trip")],
        pluginId: "archive-zip",
        operationId: "pack",
      }),
    );
    expect(job).toMatchObject({
      kind: "download",
      status: "queued",
      label: { kind: "download", items: { names: ["a.jpg", "trip"], count: 2 }, fileName: "photos.zip" },
    });
  });

  it("refuses a missing item, an operation without the download role and a disabled plugin", async () => {
    const { useCases, plugins } = await setup();
    const code = async (sources: string[], operationId = "pack") => {
      const created = await useCases.createDownloadJob.execute(OWNER_IDENTITY, {
        sources: sources.map(p),
        pluginId: "archive-zip",
        operationId,
      });
      return created.ok ? "ok" : created.error.code;
    };
    expect(await code(["/media/photos/missing"])).toBe("NOT_FOUND");
    expect(await code(["/media/photos"], "unpack")).toBe("NOT_FOUND");
    expect(await code(["/media"])).toBe("VALIDATION_ERROR");
    expect(await code(["/media/photos/a.jpg", "/media/photos/trip"])).toBe("ok");
    unwrap(await plugins.disable("archive-zip"));
    expect(await code(["/media/photos"])).toBe("NOT_FOUND");
  });

  it("is opened only by its owner, once", async () => {
    const { useCases } = await setup();
    const job = unwrap(
      await useCases.createDownloadJob.execute(OWNER_IDENTITY, {
        sources: [p("/media/photos")],
        pluginId: "archive-zip",
        operationId: "pack",
      }),
    );
    const guest = { id: unwrap(parseUserId("guest")), displayName: "Guest" };
    const foreign = await useCases.openDownload.execute(guest, job.id);
    expect(foreign.ok ? "opened" : foreign.error.code).toBe("NOT_FOUND");
    const opened = unwrap(await useCases.openDownload.execute(OWNER_IDENTITY, job.id));
    expect(opened).toMatchObject({ fileName: "photos.zip", mime: "application/zip" });
    const again = await useCases.openDownload.execute(OWNER_IDENTITY, job.id);
    expect(again.ok ? "opened" : again.error.code).toBe("INVALID_TRANSITION");
    const unknown = await useCases.openDownload.execute(OWNER_IDENTITY, "nope" as JobId);
    expect(unknown.ok ? "opened" : unknown.error.code).toBe("NOT_FOUND");
  });
});
