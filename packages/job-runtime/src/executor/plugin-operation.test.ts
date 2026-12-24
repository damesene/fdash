import type { ByteSource, VfsProvider } from "@fdash-app/application";
import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import {
  type ConflictPolicy,
  createPlan,
  domainError,
  endedOutcome,
  err,
  type JobId,
  type JobStep,
  type Operation,
  ok,
  type PlanId,
  type RecordedStep,
  type StepRef,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { executePlan } from "./plan-executor.ts";
import type { OperationIo, PluginOperationRunner, PluginOperationStep } from "./types.ts";

async function* bytes(text: string, fail = false): ByteSource {
  yield new TextEncoder().encode(text);
  if (fail) throw new Error("the plugin broke off");
}

/** A plugin whose `unpack` writes `a.txt` and `sub/b.txt` and whose `pack` writes its file output. */
function fakeRunner(options: { failAfterFirst?: boolean; outside?: boolean } = {}) {
  const runs: PluginOperationStep[] = [];
  const runner: PluginOperationRunner = {
    outputKind: (_plugin, operation) => ({ unpack: "directory", pack: "file" })[operation] as never,
    async run(operation, io: OperationIo) {
      runs.push(operation);
      const [output] = operation.declaredOutputs;
      if (output === undefined) return err(domainError("VALIDATION_ERROR", "no output"));
      if (operation.operationId === "pack") {
        const input = operation.inputs[0];
        const source = input === undefined ? undefined : io.input(input);
        if (source === undefined || !source.ok) return err(domainError("PERMISSION_DENIED", "input"));
        const sink = unwrap(await io.begin(output, 5_000));
        return sink === undefined ? ok() : sink(bytes("packed"));
      }
      if (options.outside === true) {
        const denied = await io.begin(p("/media/elsewhere.txt"), undefined);
        return denied.ok ? ok() : denied;
      }
      io.progress({ itemsTotal: 2, bytesTotal: 4 });
      const sub = output.child("sub" as never);
      unwrap(await io.mkdir(sub));
      const first = unwrap(await io.begin(output.child("a.txt" as never), 7_000));
      const firstDone = first === undefined ? ok() : await first(bytes("aa"));
      if (!firstDone.ok) return firstDone;
      const second = unwrap(await io.begin(sub.child("b.txt" as never), undefined));
      return second === undefined ? ok() : second(bytes("bb", options.failAfterFirst === true));
    },
  };
  return { runner, runs };
}

function setup() {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/in.zip", "zip bytes")
    .seedFile("/out/a.txt", "old", 500);
  return { clock, media, roots: new InMemoryRootRegistry([media]) };
}

async function run(
  env: ReturnType<typeof setup>,
  operations: Operation[],
  runner: PluginOperationRunner | undefined,
  options: {
    policy?: ConflictPolicy;
    recorded?: RecordedStep[];
    mounts?: Map<string, VfsProvider>;
  } = {},
) {
  const steps: JobStep[] = [];
  const recorded = new Map<StepRef, RecordedStep>(options.recorded?.map((step) => [step.ref, step]));
  const partials: string[] = [];
  const outcome = await executePlan({
    jobId: "job-1" as JobId,
    plan: createPlan({
      id: "plan-1" as PlanId,
      title: "Test",
      origin: { kind: "plugin", pluginId: "zip" },
      operations,
      conflictPolicy: options.policy ?? "overwrite",
    }),
    roots: env.roots,
    recordedSteps: new Map((options.recorded ?? []).map((step) => [step.ref, step])),
    continues: options.recorded !== undefined,
    signal: { aborted: false, addEventListener: () => undefined, removeEventListener: () => undefined },
    reporter: {
      progress: () => undefined,
      stepStarted: (_ref, _current, partial) => {
        if (partial !== undefined) partials.push(partial.toString());
      },
      stepDone: (step) => steps.push(step),
      stepsIntended: async (begun) => {
        for (const { ref, target, intent } of begun)
          recorded.set(ref, { ref, status: "started", target, intent });
      },
      ask: async () => undefined,
      warn: () => undefined,
    },
    clock: env.clock,
    verifyChecksum: false,
    ...(runner === undefined ? {} : { plugins: runner }),
    ...(options.mounts === undefined ? {} : { mounts: options.mounts }),
  });
  // What a store answers a continued job when every report arrived.
  const ended = steps.flatMap((step): RecordedStep[] => {
    const begun = recorded.get(step.ref);
    const kept = endedOutcome(step, begun?.status === "started" ? begun.intent : undefined);
    return kept === undefined ? [] : [{ ref: step.ref, ...kept }];
  });
  return { outcome, steps, partials, intended: [...recorded.values()], ended };
}

const unpack = (to = "/media/out"): Operation => ({
  type: "pluginOperation",
  pluginId: "zip",
  operationId: "unpack",
  input: null,
  inputs: [p("/media/in.zip")],
  declaredOutputs: [p(to)],
});

describe("plugin operations in the executor", () => {
  it("writes a directory output's files through partial files with the conflict policy", async () => {
    const env = setup();
    const { outcome, steps, partials } = await run(env, [unpack()], fakeRunner().runner);
    expect(outcome.status).toBe("succeeded");
    expect(env.media.readText("/out/a.txt")).toBe("aa");
    expect(env.media.readText("/out/sub/b.txt")).toBe("bb");
    expect(partials).toEqual(["/media/out/.fdash-partial-job-1-2", "/media/out/sub/.fdash-partial-job-1-3"]);
    expect(steps.map((step) => [step.ref, step.status, step.bytes])).toEqual([
      [steps[0]?.ref, "done", 2],
      [steps[1]?.ref, "done", 2],
      [steps[2]?.ref, "done", 0],
    ]);
    expect(unwrap(await env.media.stat(p("/media/out/a.txt"))).mtimeMs).toBe(7_000);
  });

  it("skips existing files with the skip policy and files done in an earlier attempt", async () => {
    const env = setup();
    const { outcome, steps } = await run(env, [unpack()], fakeRunner().runner, { policy: "skip" });
    expect(outcome.status).toBe("succeeded");
    expect(env.media.readText("/out/a.txt")).toBe("old");
    expect(steps[0]?.status).toBe("skipped");
  });

  describe("whose outputs were put in place without being reported", () => {
    const operations = [unpack("/media/new"), { type: "delete", path: p("/media/in.zip") } as const];

    async function begun() {
      const env = setup();
      const first = await run(env, [unpack("/media/new")], fakeRunner().runner);
      expect(first.outcome.status).toBe("succeeded");
      return { env, recorded: first.intended };
    }

    it("takes them as done when the plugin writes the same again", async () => {
      const { env, recorded } = await begun();
      const before = unwrap(await env.media.stat(p("/media/new/a.txt")));
      const { outcome } = await run(env, operations, fakeRunner().runner, { policy: "rename", recorded });
      expect(outcome).toEqual({ status: "succeeded", result: {} });
      const listed = unwrap(await env.media.list(p("/media/new")));
      expect(listed.entries.map((entry) => String(entry.name)).sort()).toEqual(["a.txt", "sub"]);
      expect(unwrap(await env.media.stat(p("/media/new/a.txt"))).identity).toBe(before.identity);
      expect(env.media.readText("/in.zip")).toBeUndefined();
    });

    it.each([
      ["skip", "UU", "zip bytes"],
      ["rename", "UU", undefined],
      ["overwrite", "aa", undefined],
    ] as const)("meets a file of the user's with %s and loses nothing", async (policy, left, archive) => {
      const { env, recorded } = await begun();
      env.media.seedFile("/new/a.txt", "UU", 7_000);
      const { outcome } = await run(env, operations, fakeRunner().runner, { policy, recorded });
      expect(outcome.status).toBe("succeeded");
      expect(env.media.readText("/new/a.txt")).toBe(left);
      expect(env.media.readText("/new/a (2).txt")).toBe(policy === "rename" ? "aa" : undefined);
      // The archive stays when one of its files was skipped.
      expect(env.media.readText("/in.zip")).toBe(archive);
    });
  });

  describe("whose outputs were changed before the job went on", () => {
    const operations = [unpack("/media/new"), { type: "delete", path: p("/media/in.zip") } as const];

    async function unpacked() {
      const env = setup();
      const first = await run(env, [unpack("/media/new")], fakeRunner().runner);
      expect(first.outcome.status).toBe("succeeded");
      return { env, recorded: first.ended };
    }

    it("writes an output that is gone again before what it was made from is deleted", async () => {
      const { env, recorded } = await unpacked();
      unwrap(await env.media.remove(p("/media/new/a.txt"), { recursive: false }));
      const { outcome, steps } = await run(env, operations, fakeRunner().runner, { recorded });
      expect(outcome).toEqual({ status: "succeeded", result: {} });
      expect(env.media.readText("/new/a.txt")).toBe("aa");
      expect(steps.map((step) => String(step.ref))).toEqual(["0:a.txt", "0:", "1:"]);
      expect(env.media.readText("/in.zip")).toBeUndefined();
    });

    it("keeps what an edited output was made from", async () => {
      const { env, recorded } = await unpacked();
      env.media.editFile("/new/a.txt", "MY NOTES", 50_000);
      const { runner, runs } = fakeRunner();
      const { outcome } = await run(env, operations, runner, { recorded });
      expect(outcome).toMatchObject({ status: "succeeded", result: { itemsSkipped: 1 } });
      expect(runs).toHaveLength(0);
      expect(env.media.readText("/new/a.txt")).toBe("MY NOTES");
      expect(env.media.readText("/in.zip")).toBe("zip bytes");
    });
  });

  it("creates a missing output folder and removes the folders it created when the plugin fails", async () => {
    const env = setup();
    const { outcome, steps } = await run(
      env,
      [unpack("/media/new")],
      fakeRunner({ failAfterFirst: true }).runner,
    );
    expect(outcome.status).toBe("failed");
    expect(env.media.readText("/new/a.txt")).toBe("aa");
    expect(env.media.exists("/new/sub")).toBe(false);
    expect(env.media.exists("/new/sub/.fdash-partial-job-1-3")).toBe(false);
    expect(steps.filter((step) => step.status === "failed")).toHaveLength(2);
  });

  it("refuses writes outside the declared outputs", async () => {
    const env = setup();
    const { outcome } = await run(env, [unpack()], fakeRunner({ outside: true }).runner);
    expect(outcome.status === "failed" ? outcome.error.code : outcome.status).toBe("PERMISSION_DENIED");
    expect(env.media.exists("/elsewhere.txt")).toBe(false);
  });

  it("writes a file output and fails without a runner", async () => {
    const env = setup();
    const pack: Operation = {
      type: "pluginOperation",
      pluginId: "zip",
      operationId: "pack",
      input: null,
      inputs: [p("/media/in.zip")],
      declaredOutputs: [p("/media/new.zip")],
    };
    expect((await run(env, [pack], fakeRunner().runner)).outcome.status).toBe("succeeded");
    expect(env.media.readText("/new.zip")).toBe("packed");
    const without = await run(setup(), [pack], undefined);
    expect(without.outcome.status === "failed" ? without.outcome.error.code : "").toBe("UNSUPPORTED");
  });

  it("copies out of a mounted root opened before the plan ran", async () => {
    const env = setup();
    const clock = new FakeClock(1_000);
    const archive = new InMemoryVfs({
      rootId: "media" as never,
      clock,
      capabilities: { writable: false },
    }).seedFile("/inside.txt", "from the archive");
    const mounted = p("/media/in.zip//zip.zip:/");
    const copy: Operation = {
      type: "copy",
      from: p("/media/in.zip//zip.zip:/inside.txt"),
      to: p("/media/inside.txt"),
    };
    const missing = await run(env, [copy], undefined);
    expect(missing.outcome.status === "failed" ? missing.outcome.error.code : "").toBe("UNSUPPORTED");
    const mounts = new Map<string, VfsProvider>([[mounted.rootKey, archiveProvider(archive, mounted)]]);
    expect((await run(env, [copy], undefined, { mounts })).outcome.status).toBe("succeeded");
    expect(env.media.readText("/inside.txt")).toBe("from the archive");
  });
});

/** The in-memory folder answering for paths in the mount (its own paths have no mount). */
function archiveProvider(vfs: InMemoryVfs, root: ReturnType<typeof p>): VfsProvider {
  const local = (path: ReturnType<typeof p>) => p(`/media/${(root.relativeSegments(path) ?? []).join("/")}`);
  return {
    root,
    capabilities: () => vfs.capabilities(),
    list: async (dir, options) => vfs.list(local(dir), options),
    stat: async (path) => {
      const entry = await vfs.stat(local(path));
      return entry.ok ? ok({ ...entry.value, path }) : entry;
    },
    read: (path, range) => vfs.read(local(path), range),
    freeSpace: () => vfs.freeSpace(),
    mkdir: (path) => vfs.mkdir(local(path)),
    write: (path, data, options) => vfs.write(local(path), data, options),
    symlink: (path, target) => vfs.symlink(local(path), target),
    rename: (from, to, options) => vfs.rename(local(from), local(to), options),
    remove: (path, options) => vfs.remove(local(path), options),
    folderLineage: (path) => vfs.folderLineage(local(path)),
    sync: (paths) => vfs.sync(paths.map(local)),
    dispose: () => vfs.dispose(),
  };
}
