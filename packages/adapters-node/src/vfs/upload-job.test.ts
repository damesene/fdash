import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createUseCases, JobCoordinator, RootResolver } from "@fdash/application";
import {
  FakeClock,
  FakeWorkerPool,
  FixedAccessPolicy,
  InMemoryBookmarkRepository,
  InMemoryTabSetRepository,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  jobTestDeps,
  RecordingLogger,
} from "@fdash/application/testing";
import { OWNER_IDENTITY, parseEntryName, unwrap, VfsPath } from "@fdash/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { LocalRootRegistry } from "./local-root-registry.ts";

const n = (text: string) => unwrap(parseEntryName(text));

/** Sends `first`, then waits for `release` before sending the rest. */
function heldSource(first: Uint8Array, rest: Uint8Array) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sent: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    sent = resolve;
  });
  async function* source() {
    yield first;
    sent();
    await gate;
    yield rest;
  }
  return { source: source(), started, release: () => release() };
}

/** Upload jobs on a real disk (ADR-0029): the temporary file of a cancelled upload is gone. */
describe("upload jobs on a local root", () => {
  let temp: TempDir;
  beforeEach(() => {
    temp = createTempDir("upload-job");
    mkdirSync(join(temp.path, "in"));
  });
  afterEach(() => temp.remove());

  function setup() {
    const clock = new FakeClock(1000);
    const roots = new LocalRootRegistry([{ id: "media", path: temp.path, writable: true }]);
    const base = jobTestDeps(clock);
    const coordinator = new JobCoordinator({
      jobs: base.jobs,
      pool: new FakeWorkerPool(),
      events: base.events,
      clock,
      logger: new RecordingLogger(),
      limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
    });
    const useCases = createUseCases({
      ...base,
      scheduler: coordinator,
      uploads: coordinator.uploads,
      roots,
      resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
      access: new FixedAccessPolicy("allow"),
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      userData: new InMemoryUserDataStore([]),
      userDataKeys: [],
      limits: { maxWriteFileBytes: 1024, maxUploadBytes: 1024 * 1024 },
    });
    return { base, coordinator, useCases };
  }

  it("writes the files and folders, and a cancel mid-file leaves no temporary file", async () => {
    const { base, coordinator, useCases } = setup();
    const target = unwrap(VfsPath.parseText("/media/in"));
    const outcome = unwrap(
      await useCases.createUploadJob.execute(OWNER_IDENTITY, {
        target,
        folders: [[n("tree"), n("empty")]],
        files: [
          { path: [n("tree"), n("a.txt")], size: 2 },
          { path: [n("big.bin")], size: 8 },
        ],
        conflictPolicy: "ask",
      }),
    );
    if (outcome.kind !== "started") throw new Error("not started");
    const id = outcome.job.id;
    unwrap(
      await useCases.sendUploadFile.execute(
        OWNER_IDENTITY,
        id,
        0,
        (async function* () {
          yield new TextEncoder().encode("AA");
        })(),
      ),
    );
    expect(readFileSync(join(temp.path, "in", "tree", "a.txt"), "utf8")).toBe("AA");
    expect(readdirSync(join(temp.path, "in", "tree")).sort()).toEqual(["a.txt", "empty"]);
    const held = heldSource(new Uint8Array(4).fill(1), new Uint8Array(4).fill(2));
    const sending = useCases.sendUploadFile.execute(OWNER_IDENTITY, id, 1, held.source);
    await held.started;
    // The bytes so far are in a temporary file next to where the file goes.
    expect(readdirSync(join(temp.path, "in")).some((name) => name.startsWith(".fdash-upload-"))).toBe(true);
    unwrap(await coordinator.cancel(id));
    held.release();
    const result = await sending;
    expect(!result.ok && result.error.code).toBe("CANCELLED");
    expect(readdirSync(join(temp.path, "in")).sort()).toEqual(["tree"]);
    expect(unwrap(await base.jobs.get(id))).toMatchObject({
      status: "cancelled",
      progress: { itemsDone: 1 },
    });
  });
});
