import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SqliteDatabase, SqliteJobRepository } from "@fdash-app/adapters-node/server";
import { testPath as p } from "@fdash-app/application/testing";
import {
  createPlan,
  createPlanJob,
  type JobId,
  type Operation,
  OWNER_IDENTITY,
  type PlanId,
  unwrap,
} from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PLUGIN_HOST_ENTRY, untilStatus, WORKER_ENTRY } from "../test-support/isolation-core.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { startCore } from "./start-core.ts";

describe("startCore", () => {
  let dir: TempDir;

  beforeEach(() => {
    dir = createTempDir("start-core");
    for (const name of ["media/in", "media/out", "plugins", "config"])
      mkdirSync(join(dir.path, name), { recursive: true });
  });

  afterEach(() => dir.remove());

  it("stops a running job and saves all its finished steps when it shuts down", async () => {
    const count = 3000;
    for (let index = 0; index < count; index += 1) writeFileSync(join(dir.path, "media/in", `${index}`), "x");
    const root = JSON.stringify(join(dir.path, "media"));
    const configFile = join(dir.path, "config", "fdash.yaml");
    writeFileSync(
      configFile,
      `server:\n  logLevel: error\nroots:\n  - id: media\n    path: ${root}\n    writable: true\n`,
    );
    const started = await startCore({
      paths: {
        configFile,
        appDir: dir.path,
        builtinPluginsDir: join(dir.path, "plugins"),
        pluginHostEntry: PLUGIN_HOST_ENTRY,
        workerEntry: WORKER_ENTRY,
      },
      env: {},
      version: "test",
      exit: () => undefined,
    });
    if (!started.ok) throw new Error(started.message);
    const operations: Operation[] = Array.from({ length: count }, (_, index) => ({
      type: "move",
      from: p(`/media/in/${index}`),
      to: p(`/media/out/${index}`),
    }));
    const plan = createPlan({
      id: "plan-stopped" as PlanId,
      title: "Stopped",
      origin: { kind: "core" },
      operations,
      conflictPolicy: "ask",
    });
    const id = "job-stopped" as JobId;
    const { core } = started.value;
    unwrap(
      await core.coordinator.submit(createPlanJob({ id, ownerId: OWNER_IDENTITY.id, plan, now: Date.now() })),
    );
    await untilStatus(core, id, ["running"]);
    while (readdirSync(join(dir.path, "media/out")).length < 200) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await started.value.shutdown();

    const moved = readdirSync(join(dir.path, "media/out")).length;
    expect(moved).toBeLessThan(count);
    const database = SqliteDatabase.open(join(dir.path, "config", "fdash.db"));
    try {
      const jobs = new SqliteJobRepository(database);
      expect(unwrap(await jobs.get(id)).status).toBe("interrupted");
      const done = unwrap(await jobs.steps(id)).filter((step) => step.status === "done");
      expect(done).toHaveLength(moved);
    } finally {
      database.close();
    }
  }, 60_000);
});
