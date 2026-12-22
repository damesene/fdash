import {
  createPlan,
  createPlanJob,
  createPluginTaskJob,
  type Job,
  type JobId,
  type Operation,
  OWNER_IDENTITY,
  type PlanId,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { PluginManager } from "../plugins/plugin-manager.ts";
import { FakeJobScheduler } from "../testing/fake-job-control.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { DisablePlugin, EnablePlugin, ListPlugins } from "./plugins.ts";

async function setup() {
  const plugins = new PluginManager({
    discovery: new InMemoryPluginDiscovery([discovered(testPluginManifest("checksum"))]),
    state: new InMemoryPluginStateRepository(),
    events: new RecordingEventPublisher(),
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
  });
  unwrap(await plugins.load());
  const stopped: string[] = [];
  const jobs = new InMemoryJobRepository();
  const deps = {
    plugins,
    pluginHosts: { stop: async (id: string) => void stopped.push(id) },
    access: new FixedAccessPolicy("allow"),
    jobs,
    scheduler: new FakeJobScheduler(jobs),
  };
  return { deps, stopped, jobs };
}

describe("plugin use cases", () => {
  it("lists the plugins with no restart required while nothing is pending", async () => {
    const { deps } = await setup();
    const listed = unwrap(await new ListPlugins(deps).execute(OWNER_IDENTITY));
    expect(listed.restartRequired).toBe(false);
    expect(listed.plugins.map((plugin) => plugin.id)).toEqual(["checksum"]);
  });

  it("disabling stops the plugin's host; enabling does not start it", async () => {
    const { deps, stopped } = await setup();
    expect(unwrap(await new DisablePlugin(deps).execute(OWNER_IDENTITY, "checksum")).status).toBe("disabled");
    expect(stopped).toEqual(["checksum"]);
    expect(unwrap(await new EnablePlugin(deps).execute(OWNER_IDENTITY, "checksum")).status).toBe("enabled");
    expect(stopped).toEqual(["checksum"]);
  });

  it("disabling cancels the plugin's queued and running tasks, not those of other plugins", async () => {
    const { deps, jobs } = await setup();
    const task = (id: string, pluginId: string, status: "queued" | "running" | "succeeded") =>
      jobs.save({
        ...createPluginTaskJob({
          id: id as JobId,
          ownerId: OWNER_IDENTITY.id,
          task: { pluginId, taskName: "hash", input: null, pluginVersion: "1.0.0" },
          label: { kind: "plugin", pluginId, title: id },
          now: 0,
        }),
        status,
      });
    await task("queued", "checksum", "queued");
    await task("running", "checksum", "running");
    await task("done", "checksum", "succeeded");
    await task("other", "other", "running");
    unwrap(await new DisablePlugin(deps).execute(OWNER_IDENTITY, "checksum"));
    expect([...deps.scheduler.cancelled].sort()).toEqual(["queued", "running"]);
  });

  it("disabling cancels plan and download jobs that run the plugin's operations or read its mounts (M5-6)", async () => {
    const { deps, jobs } = await setup();
    const plan = (id: string, operations: readonly Operation[]) =>
      createPlan({
        id: id as PlanId,
        title: id,
        origin: { kind: "core" },
        operations,
        conflictPolicy: "skip",
      });
    const planJob = (id: string, operation: Operation, status: "queued" | "running" = "running") =>
      jobs.save({
        ...createPlanJob({
          id: id as JobId,
          ownerId: OWNER_IDENTITY.id,
          plan: plan(id, [operation]),
          now: 0,
        }),
        status,
      });
    const pack = (pluginId: string): Operation => ({
      type: "pluginOperation",
      pluginId,
      operationId: "pack",
      input: null,
      inputs: [p("/media/a.txt")],
      declaredOutputs: [p("/media/a.zip")],
    });
    await planJob("operation", pack("checksum"), "queued");
    await planJob("other-operation", pack("other"));
    await planJob("copy-out", {
      type: "copy",
      from: p("/media/a.zip//checksum.zip:/inside.txt"),
      to: p("/media/out/inside.txt"),
    });
    await planJob("plain-copy", { type: "copy", from: p("/media/a.txt"), to: p("/media/b.txt") });
    // A download job holds no plan; what it runs lives with the download scheduler (ADR-0033).
    const { plan: _none, ...download } = createPlanJob({
      id: "download" as JobId,
      ownerId: OWNER_IDENTITY.id,
      plan: plan("download", []),
      now: 0,
    });
    await jobs.save({ ...download, kind: "download", status: "running" });
    const downloads = {
      planned: (job: Job): Job =>
        job.id === "download" ? { ...job, plan: plan("d", [pack("checksum")]) } : job,
    };
    unwrap(await new DisablePlugin({ ...deps, downloads }).execute(OWNER_IDENTITY, "checksum"));
    expect([...deps.scheduler.cancelled].sort()).toEqual(["copy-out", "download", "operation"]);
  });

  it("asks for `manage` on the plugin before changing it, and stops nothing for an unknown one", async () => {
    const { deps, stopped } = await setup();
    const access = new FixedAccessPolicy("allow");
    const missing = await new DisablePlugin({ ...deps, access }).execute(OWNER_IDENTITY, "nope");
    expect(missing.ok ? undefined : missing.error.code).toBe("NOT_FOUND");
    expect(stopped).toEqual([]);
    expect(access.checks).toEqual([{ action: "manage", resource: { kind: "plugin", pluginId: "nope" } }]);
  });
});
