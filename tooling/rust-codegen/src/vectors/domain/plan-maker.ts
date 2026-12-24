import * as domain from "@fdash-app/domain";
import type { DomainMaker } from "./maker.ts";

type Kind = domain.OperationType;
const KINDS: readonly Kind[] = ["mkdir", "copy", "move", "rename", "delete", "writeFile", "pluginOperation"];

const POLICIES = domain.CONFLICT_POLICIES;
export const policy = ({ random }: DomainMaker) => random.pick(POLICIES);

export function operation(maker: DomainMaker, type: Kind = maker.random.pick(KINDS)): domain.Operation {
  switch (type) {
    case "mkdir":
    case "delete":
      return { type, path: maker.path() };
    case "copy":
    case "move":
      return { type, from: maker.path(), to: maker.path() };
    case "rename":
      return { type, path: maker.path(), newName: maker.smallName() };
    case "writeFile":
      return { type, path: maker.path(), content: new Uint8Array(maker.random.below(5)) };
    case "pluginOperation":
      return {
        type,
        pluginId: maker.random.pick(["acme", "acme", "acme", ""]),
        operationId: maker.random.pick(["pack", "unpack", "unpack", "gone", ""]),
        input: jsonValue(maker),
        inputs: maker.paths(2),
        declaredOutputs: maker.paths(2),
      };
  }
}

const jsonValue = ({ random }: DomainMaker): domain.JsonValue =>
  random.pick([null, true, 1.5, "a\udc80", ["x", {}], { level: 9, "2": [1], "1": false }]);

/** Operations of one kind, as the core builds them, or of any. */
export function operations(maker: DomainMaker, most: number): domain.Operation[] {
  const kind = maker.maybe(() => maker.random.pick(KINDS), 0.4);
  return maker.list(most, () => operation(maker, kind));
}

export function plan(maker: DomainMaker, most = 3): domain.Plan {
  return domain.createPlan({
    id: "plan-1" as domain.PlanId,
    title: maker.random.pick(["Copy", "Unpack \u201ca\u201d", "\ud800"]),
    origin: maker.random.chance(0.7) ? { kind: "core" } : { kind: "plugin", pluginId: "acme" },
    operations: operations(maker, most),
    conflictPolicy: policy(maker),
  });
}
