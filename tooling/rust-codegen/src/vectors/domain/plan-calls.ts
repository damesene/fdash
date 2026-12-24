import * as domain from "@fdash-app/domain";
import type { Calls } from "../lines.ts";
import type { DomainMaker } from "./maker.ts";
import { domainCalls, type Many } from "./plain.ts";
import { operation, operations, plan, policy } from "./plan-maker.ts";

const id = "plan-1" as domain.PlanId;

/** Operations, plans, their builders and the validator. */
export function planCalls(many: Many): Calls[] {
  return [
    domainCalls(
      "operationPaths",
      many("operations", (maker) => operation(maker)),
      (value) => ({
        targets: domain.operationTargets(value),
        writes: domain.operationWrites(value),
        sources: domain.operationSources(value),
        removesSource: domain.removesSource(value),
      }),
    ),
    domainCalls("excludeOperations", many("exclude", planAndIndexes), ([value, excluded]) =>
      domain.excludeOperations(value, new Set(excluded)),
    ),
    domainCalls("validatePlan", many("validate", planAndContext, 4), ([value, roots, limit]) => {
      const checked = domain.validatePlan(value, {
        roots: new Map(roots),
        pluginOutputKind: (pluginId, operationId) =>
          pluginId === "acme" ? OUTPUT_KINDS.get(operationId) : undefined,
        maxWriteFileBytes: limit,
      });
      return checked.ok ? null : checked.error;
    }),
    domainCalls("buildTransferPlan", many("transfers", transfer), (input) =>
      domain.buildTransferPlan({ id, ...input }),
    ),
    domainCalls("buildCreateFolderPlan", many("folder", folder), (input) =>
      domain.buildCreateFolderPlan({ id, ...input }),
    ),
    domainCalls("buildCreateFoldersPlan", many("folders", folders), (input) =>
      domain.buildCreateFoldersPlan({ id, ...input }),
    ),
    domainCalls("buildRenamePlan", many("renames", rename), (input) =>
      domain.buildRenamePlan({ id, ...input }),
    ),
    domainCalls(
      "buildDeletePlan",
      many("deletes", (maker) => ({ paths: maker.paths(2) })),
      (input) => domain.buildDeletePlan({ id, ...input }),
    ),
  ];
}

const planAndIndexes = (maker: DomainMaker) =>
  [plan(maker, 4), maker.list(3, () => maker.random.below(5))] as const;

const OUTPUT_KINDS = new Map([
  ["pack", "file"],
  ["unpack", "directory"],
] as const) as ReadonlyMap<string, "file" | "directory">;

type Roots = readonly (readonly [domain.RootKey, domain.RootCapabilities])[];

/** A plan, the roots it names (now and then one is not known) and the limit of written files. */
function planAndContext(maker: DomainMaker): readonly [domain.Plan, Roots, number] {
  const value = maker.meeting(() => ({ ...plan(maker), operations: operations(maker, 4) }));
  const paths = value.operations.flatMap((one) => [
    ...domain.operationWrites(one),
    ...domain.operationSources(one),
  ]);
  const keys = [...new Set(paths.flatMap(domain.pathLineage).map((path) => path.rootKey))];
  const known = keys.filter(() => maker.random.chance(0.95));
  return [value, known.map((key) => [key, capabilities(maker)] as const), 3];
}

const capabilities = ({ random }: DomainMaker): domain.RootCapabilities => ({
  writable: random.chance(0.85),
  caseSensitive: random.chance(0.5),
  supportsSymlinks: true,
  supportsPosixPermissions: true,
});

const transfer = (maker: DomainMaker) => ({
  kind: maker.random.pick(["copy", "move"] as const),
  sources: maker.paths(3),
  targetDir: maker.path(),
  conflictPolicy: policy(maker),
});

const folder = (maker: DomainMaker) => ({ parent: maker.path(), name: maker.name() });

const folders = (maker: DomainMaker) => ({
  parent: maker.path(),
  folders: maker.list(3, () => maker.names(3)),
});

const rename = (maker: DomainMaker) => {
  const path = maker.path();
  const newName = maker.maybe(() => path.name, 0.2) ?? maker.name();
  return { path, newName };
};
