import {
  createPluginTaskJob,
  domainError,
  type EntryName,
  err,
  type JobId,
  OWNER_IDENTITY,
  ok,
  type RootId,
  type UserId,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import { PendingForms } from "../plugins/pending-forms.ts";
import { PluginManager } from "../plugins/plugin-manager.ts";
import type { PluginAction } from "../plugins.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeJobScheduler } from "../testing/fake-job-control.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryJobRepository } from "../testing/in-memory-job-repository.ts";
import { InMemoryPlanStore } from "../testing/in-memory-plan-store.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { SequentialIdGenerator } from "../testing/sequential-id-generator.ts";
import { testPath as p } from "../testing/test-path.ts";
import { GetJobReport, InvokePluginCommand } from "./plugin-commands.ts";
import { CancelPluginForm, SubmitPluginForm } from "./plugin-forms.ts";

const COMMAND = "checksum.sha256";
const name = (text: string) => text as EntryName;
const context = { selection: [p("/media/a.txt")], cwd: p("/media"), layout: "dual", pointer: "fine" };

async function setup(
  answer: PluginAction | "fails" = { type: "none" },
  capabilities: readonly string[] = [],
) {
  const clock = new FakeClock();
  const roots = new InMemoryRootRegistry([
    new InMemoryVfs({ rootId: "media" as RootId, clock }).seedFile("/a.txt", "a"),
  ]);
  const manifest = testPluginManifest("checksum", { version: "3.1.0", name: "Checksum" });
  const plugins = new PluginManager({
    discovery: new InMemoryPluginDiscovery([
      discovered({
        ...manifest,
        capabilities: { requires: [], uses: capabilities },
        contributes: {
          ...manifest.contributes,
          commands: [{ id: COMMAND, title: "SHA-256", placements: ["palette"], keys: [], variants: [] }],
          operations: [{ id: "unpack", title: "Unpack", output: "directory" }],
        },
      }),
    ]),
    state: new InMemoryPluginStateRepository(),
    events: new RecordingEventPublisher(),
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: ["jobs.drafts"] },
  });
  unwrap(await plugins.load());
  const jobs = new InMemoryJobRepository();
  const scheduler = new FakeJobScheduler(jobs);
  const calls: unknown[] = [];
  const access = new FixedAccessPolicy("allow");
  const plans = new InMemoryPlanStore(clock);
  const forms = new PendingForms({ clock, ids: new SequentialIdGenerator("form") });
  const useCase = new InvokePluginCommand({
    forms,
    plugins,
    pluginHosts: {
      call: async (pluginId, call) => {
        calls.push({ pluginId, call });
        return (answer === "fails" ? err(domainError("PLUGIN_ERROR", "boom")) : ok(answer)) as never;
      },
    },
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1_000 }),
    access,
    plans,
    jobs,
    scheduler,
    ids: new SequentialIdGenerator("id"),
    clock,
    limits: { maxWriteFileBytes: 1024, maxUploadBytes: 1024 },
  });
  return { useCase, scheduler, calls, access, plans, plugins, jobs, forms, clock };
}

describe("InvokePluginCommand", () => {
  it("calls the plugin with the context and starts a task as a plugin task job with the plugin version", async () => {
    const { useCase, scheduler, calls } = await setup({ type: "startTask", taskId: "hash", input: { a: 1 } });
    const outcome = unwrap(await useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context));
    expect(calls).toEqual([
      { pluginId: "checksum", call: { method: "commands.invoke", commandId: COMMAND, context } },
    ]);
    expect(outcome.type).toBe("task");
    expect(scheduler.submitted[0]).toMatchObject({
      kind: "pluginTask",
      status: "queued",
      // No title of its own: its command's title from the manifest and the selection.
      label: {
        kind: "plugin",
        pluginId: "checksum",
        commandId: COMMAND,
        title: "SHA-256",
        items: { names: ["a.txt"], count: 1 },
      },
      ownerId: "owner",
      task: { pluginId: "checksum", taskName: "hash", input: { a: 1 }, pluginVersion: "3.1.0" },
    });
  });

  it("labels a task with the plugin's own title for it when it gives one", async () => {
    const { useCase, scheduler } = await setup({
      type: "startTask",
      taskId: "hash",
      input: null,
      label: "SHA-256 of 1 file",
    });
    unwrap(await useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context));
    expect(scheduler.submitted[0]?.label).toEqual({
      kind: "plugin",
      pluginId: "checksum",
      commandId: COMMAND,
      title: "SHA-256 of 1 file",
    });
  });

  it("stores a proposed plan for the preview, never running it", async () => {
    const plan = {
      title: "Make",
      operations: [{ type: "mkdir" as const, path: p("/media/new") }],
      conflictPolicy: "skip" as const,
    };
    const { useCase, scheduler, plans } = await setup({ type: "submitPlan", plan });
    const outcome = unwrap(await useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context));
    if (outcome.type !== "plan") throw new Error(`expected a plan, got ${outcome.type}`);
    expect(outcome.plan.plan.origin).toEqual({ kind: "plugin", pluginId: "checksum" });
    expect(outcome.plan.plan.requiresConfirmation).toBe(true);
    expect(unwrap(await plans.get(outcome.plan.plan.id, OWNER_IDENTITY.id)).plan.title).toBe("Make");
    expect(scheduler.submitted).toEqual([]);
  });

  it("creates a job waiting for Start from a template of a plugin that declares jobs.drafts", async () => {
    const template = {
      title: "Unpack a.txt",
      conflictPolicy: "skip" as const,
      operations: [
        { operationId: "unpack", input: null, inputs: [p("/media/a.txt")], declaredOutputs: [[name("a")]] },
      ],
    };
    const { useCase, scheduler, jobs } = await setup({ type: "createDraft", template }, ["jobs.drafts"]);
    const outcome = unwrap(await useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context));
    if (outcome.type !== "draft") throw new Error(`expected a draft, got ${outcome.type}`);
    expect(outcome.job.job).toMatchObject({
      status: "draft",
      label: { kind: "plugin", pluginId: "checksum", commandId: COMMAND, title: "Unpack a.txt" },
      ownerId: "owner",
    });
    expect(outcome.job.job.draft).toMatchObject({
      kind: "planTemplate",
      pluginId: "checksum",
      pluginVersion: "3.1.0",
      conflictPolicy: "skip",
    });
    expect(unwrap(await jobs.get(outcome.job.job.id)).status).toBe("draft");
    expect(scheduler.submitted).toEqual([]);

    const refuse = async (answer: PluginAction, capabilities: readonly string[] = ["jobs.drafts"]) => {
      const result = await (await setup(answer, capabilities)).useCase.execute(
        OWNER_IDENTITY,
        "checksum",
        COMMAND,
        context,
      );
      return result.ok ? undefined : result.error.code;
    };
    expect(await refuse({ type: "createDraft", template }, [])).toBe("PLUGIN_ERROR");
    const undeclared = { ...template, operations: [{ ...template.operations[0], operationId: "pack" }] };
    expect(await refuse({ type: "createDraft", template: undeclared as typeof template })).toBe(
      "PLUGIN_ERROR",
    );
    const gone = { ...template, operations: [{ ...template.operations[0], inputs: [p("/media/gone.zip")] }] };
    expect(await refuse({ type: "createDraft", template: gone as typeof template })).toBe("NOT_FOUND");
    expect(await refuse({ type: "createDraft", template: { ...template, operations: [] } })).toBe(
      "VALIDATION_ERROR",
    );
  });

  it("refuses an invalid plan, a form, undeclared commands and disabled plugins", async () => {
    const outside = {
      title: "x",
      operations: [{ type: "mkdir" as const, path: p("/nowhere/x") }],
      conflictPolicy: "skip" as const,
    };
    expect(
      (
        await (
          await setup({ type: "submitPlan", plan: outside })
        ).useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context)
      ).ok,
    ).toBe(false);
    const formFor = (submitCommand: string) =>
      ({
        type: "openForm",
        form: { title: "Ask", schema: { type: "object", properties: {} }, submitCommand },
      }) as const;
    const form = await (await setup(formFor("checksum.other"))).useCase.execute(
      OWNER_IDENTITY,
      "checksum",
      COMMAND,
      context,
    );
    // A form must answer to a command the plugin declares.
    expect(form.ok ? undefined : form.error.code).toBe("PLUGIN_ERROR");
    const { useCase, calls, plugins } = await setup();
    const undeclared = await useCase.execute(OWNER_IDENTITY, "checksum", "checksum.other", context);
    expect(undeclared.ok ? undefined : undeclared.error.code).toBe("NOT_FOUND");
    unwrap(await plugins.disable("checksum"));
    const disabled = await useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context);
    expect(disabled.ok ? undefined : disabled.error.code).toBe("PLUGIN_ERROR");
    expect(calls).toEqual([]);
  });

  it("passes a message and a path to open on, and a plugin failure as an error", async () => {
    const message = await (await setup({ type: "showMessage", level: "info", text: "Hi" })).useCase.execute(
      OWNER_IDENTITY,
      "checksum",
      COMMAND,
      context,
    );
    expect(unwrap(message)).toEqual({ type: "message", level: "info", text: "Hi" });
    const opened = await (await setup({ type: "openPath", path: p("/media/a.txt") })).useCase.execute(
      OWNER_IDENTITY,
      "checksum",
      COMMAND,
      context,
    );
    expect(unwrap(opened)).toEqual({ type: "openPath", path: p("/media/a.txt") });
    const failed = await (await setup("fails")).useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context);
    expect(failed.ok ? undefined : failed.error.code).toBe("PLUGIN_ERROR");
  });
});

describe("GetJobReport", () => {
  it("returns the report of the owner's job only", async () => {
    const { jobs } = await setup();
    const job = createPluginTaskJob({
      id: "job-1" as JobId,
      ownerId: "someone" as UserId,
      task: { pluginId: "checksum", taskName: "hash", input: null, pluginVersion: "1.0.0" },
      label: { kind: "plugin", pluginId: "checksum", title: "Hash" },
      now: 0,
    });
    unwrap(await jobs.save(job));
    unwrap(
      await jobs.saveReport(job.id, { columns: [{ id: "n", title: "N", kind: "number" }], rows: [{ n: 1 }] }),
    );
    const getReport = new GetJobReport({ jobs, access: new FixedAccessPolicy("allow") });
    const hidden = await getReport.execute(OWNER_IDENTITY, job.id);
    expect(hidden.ok ? undefined : hidden.error.code).toBe("NOT_FOUND");
    unwrap(await jobs.save({ ...job, ownerId: OWNER_IDENTITY.id }));
    expect(unwrap(await getReport.execute(OWNER_IDENTITY, job.id)).rows).toEqual([{ n: 1 }]);
  });
});

describe("plugin forms (brief 8.6)", () => {
  const schema = {
    type: "object",
    properties: { name: { type: "string", minLength: 1 }, level: { type: "integer", maximum: 9 } },
    required: ["name"],
  } as const;
  const openForm: PluginAction = {
    type: "openForm",
    form: {
      title: "Pack",
      schema,
      initialValues: { name: "a.zip" },
      submitCommand: COMMAND,
      context: { k: 1 },
    },
  };

  async function formSetup() {
    const setupResult = await setup(openForm);
    const submit = new SubmitPluginForm({
      access: setupResult.access,
      forms: setupResult.forms,
      commands: setupResult.useCase,
    });
    const cancel = new CancelPluginForm({ access: setupResult.access, forms: setupResult.forms });
    return { ...setupResult, submit, cancel };
  }

  it("keeps the form and answers it by running the plugin's command where it was opened", async () => {
    const { useCase, submit, calls } = await formSetup();
    const outcome = unwrap(await useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context));
    // The client gets the form without the plugin's command or context.
    expect(outcome).toEqual({
      type: "form",
      form: { id: "form-000001", title: "Pack", schema, values: { name: "a.zip" } },
    });
    const refused = await submit.execute(OWNER_IDENTITY, "checksum", "form-000001", { name: "", level: 12 });
    expect(refused.ok ? undefined : refused.error.code).toBe("VALIDATION_ERROR");
    // A refused answer leaves the form open; a valid one runs the command with values and context.
    unwrap(await submit.execute(OWNER_IDENTITY, "checksum", "form-000001", { name: "b.zip", level: 3 }));
    expect(calls.at(-1)).toEqual({
      pluginId: "checksum",
      call: {
        method: "commands.invoke",
        commandId: COMMAND,
        context: { ...context, formValues: { name: "b.zip", level: 3 }, formContext: { k: 1 } },
      },
    });
    const again = await submit.execute(OWNER_IDENTITY, "checksum", "form-000001", { name: "b.zip" });
    expect(again.ok ? undefined : again.error.code).toBe("NOT_FOUND");
  });

  it("closes a cancelled or expired form, and refuses another owner's or plugin's answer", async () => {
    const { useCase, submit, cancel, clock } = await formSetup();
    unwrap(await useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context));
    const stranger = { ...OWNER_IDENTITY, id: "someone" as typeof OWNER_IDENTITY.id };
    const foreign = await submit.execute(stranger, "checksum", "form-000001", { name: "x" });
    expect(foreign.ok ? undefined : foreign.error.code).toBe("NOT_FOUND");
    const otherPlugin = await submit.execute(OWNER_IDENTITY, "other", "form-000001", { name: "x" });
    expect(otherPlugin.ok ? undefined : otherPlugin.error.code).toBe("NOT_FOUND");
    unwrap(await cancel.execute(OWNER_IDENTITY, "checksum", "form-000001"));
    unwrap(await cancel.execute(OWNER_IDENTITY, "checksum", "form-000001"));
    const cancelled = await submit.execute(OWNER_IDENTITY, "checksum", "form-000001", { name: "x" });
    expect(cancelled.ok ? undefined : cancelled.error.code).toBe("NOT_FOUND");
    unwrap(await useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context));
    clock.advance(31 * 60_000);
    const expired = await submit.execute(OWNER_IDENTITY, "checksum", "form-000002", { name: "x" });
    expect(expired.ok ? undefined : expired.error.code).toBe("NOT_FOUND");
  });

  it("refuses a form whose initial values do not fit its schema", async () => {
    const bad: PluginAction = {
      type: "openForm",
      form: { title: "Pack", schema, initialValues: { name: 3 }, submitCommand: COMMAND },
    };
    const { useCase } = await setup(bad);
    const opened = await useCase.execute(OWNER_IDENTITY, "checksum", COMMAND, context);
    expect(opened.ok ? undefined : opened.error.code).toBe("PLUGIN_ERROR");
  });
});
