import * as domain from "@fdash-app/domain";
import type { DomainMaker } from "./maker.ts";
import { plan, policy } from "./plan-maker.ts";

export const jobIds = { id: "job-1" as domain.JobId, ownerId: domain.OWNER_USER_ID, now: 1_000 };

const labelItems = (maker: DomainMaker) => domain.labelItems(maker.paths(3));

function label(maker: DomainMaker): domain.JobLabel {
  const { random } = maker;
  const items = labelItems(maker);
  const target = maker.path();
  return random.pick<() => domain.JobLabel>([
    () => ({ kind: random.pick(["copy", "move"]), items, ...maker.option("target", () => target) }),
    () => ({ kind: "delete", items }),
    () => ({ kind: "rename", items, newName: maker.name() }),
    () => ({ kind: random.pick(["newFolder", "upload"]), items, target }),
    () => ({ kind: "download", items, fileName: maker.name() }),
    () => ({ kind: "text", text: "Copy \ud800" }),
    () => ({
      kind: "plugin",
      pluginId: "acme",
      title: "Pack",
      ...maker.option("commandId", () => "acme.pack"),
      ...maker.option("items", () => items),
    }),
  ])();
}

const count = ({ random }: DomainMaker) => random.pick([0, 1, 4096, Number.MAX_SAFE_INTEGER]);

const progress = (maker: DomainMaker): domain.JobProgress => ({
  phase: maker.random.pick(["scanning", "working"]),
  bytesDone: count(maker),
  itemsDone: count(maker),
  ...maker.option("waiting", () => true as const),
  ...maker.option("bytesTotal", () => count(maker)),
  ...maker.option("itemsTotal", () => count(maker)),
  ...maker.option("currentItem", () => maker.path()),
});

export const template = (maker: DomainMaker): domain.PlanTemplateDraft => ({
  kind: "planTemplate",
  title: maker.random.pick(["Unpack", "Unpack", " \u00a0", "", "\u0085"]),
  pluginId: "acme",
  pluginVersion: "1.2.0",
  operations: maker.list(2, () => ({
    operationId: "unpack",
    input: { level: 1 },
    inputs: maker.paths(1),
    declaredOutputs: maker.list(2, () => maker.names(2)),
  })),
  conflictPolicy: policy(maker),
});

const draft = (maker: DomainMaker): domain.JobDraft =>
  maker.random.chance(0.6)
    ? { kind: "transfer", mode: maker.random.pick(["copy", "cut"]), sources: maker.paths(3) }
    : template(maker);

const task: domain.JobTask = {
  pluginId: "acme",
  taskName: "scan",
  input: { deep: [1, null] },
  pluginVersion: "1.0.0",
};

const result = (maker: DomainMaker): domain.JobResult => ({
  ...maker.option("planId", () => "plan-2" as domain.PlanId),
  ...maker.option("report", () => ({ rows: 3, ...maker.option("title", () => "Found") })),
  ...maker.option("itemsSkipped", () => 2),
  ...maker.option("warnings", () => ["slow", "\udfff"]),
});

export const failure = domain.domainError("IO_ERROR", "The disk is gone", { reason: "EIO" });

/** A job of any status with any fields, also ones that do not come together. */
export const job = (maker: DomainMaker, status = maker.random.pick(domain.JOB_STATUSES)): domain.Job => ({
  id: jobIds.id,
  kind: maker.random.pick(["plan", "plan", "plan", "pluginTask", "upload", "download"]),
  status,
  ownerId: jobIds.ownerId,
  label: label(maker),
  progress: progress(maker),
  createdAt: 500,
  attempt: 1 + maker.random.below(3),
  ...maker.option("plan", () => plan(maker, 2)),
  ...maker.option("draft", () => draft(maker)),
  ...maker.option("task", () => task, 0.2),
  ...maker.option("result", () => result(maker), 0.2),
  ...maker.option("error", () => failure, 0.2),
  ...maker.option("startedAt", () => 700),
  ...maker.option("finishedAt", () => 900, 0.2),
  ...maker.option("notResumable", () => ({ reason: "The plugin is gone" }), 0.2),
  ...maker.option("retriedAs", () => "job-0" as domain.JobId, 0.2),
});
