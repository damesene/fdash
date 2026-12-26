import { emitMethodBase, emitMethods } from "./emit-methods.ts";
import { emitIndex, emitSdkTypes, emitTypesTest } from "./emit-modules.ts";
import { emitPlanSchemas, emitSchemas } from "./emit-schemas.ts";
import { emitInterfaces, emitPlanTypes, emitTypes } from "./emit-types.ts";
import { groupTypes } from "./plan-types.ts";
import type { WitModel } from "./wit-model.ts";
import { parseWit } from "./wit-parser.ts";
import { resolveWit } from "./wit-resolve.ts";

/** Where the WIT lives and where the generated files go, relative to the repository root. */
export const WIT_DIR = "packages/contracts/wit";
export const CONTRACTS_OUT = "packages/contracts/src/generated";
export const SDK_OUT = "packages/plugin-sdk/src/generated";
const WORLDS = { base: "base", full: "plugin" } as const;

export interface WitSource {
  readonly name: string;
  readonly source: string;
}

export interface GeneratedFile {
  /** Relative to the repository root. */
  readonly path: string;
  readonly content: string;
}

/** Parses and checks the WIT files of one package (sorted by name, so the order is stable). */
export function loadModel(sources: readonly WitSource[]): WitModel {
  const sorted = [...sources].sort((a, b) => a.name.localeCompare(b.name));
  return resolveWit(
    sorted.map((file) => parseWit(file.source, `${WIT_DIR}/${file.name}`)),
    WORLDS,
  );
}

/** Every generated file, in memory. Throws `WitError` on WIT outside the conventions. */
export function generatePluginRuntime(sources: readonly WitSource[]): GeneratedFile[] {
  const model = loadModel(sources);
  const groups = groupTypes(model);
  const ofPlans =
    groups.plan.length === 0
      ? []
      : [
          { path: `${CONTRACTS_OUT}/plugin-runtime-plan-types.ts`, content: emitPlanTypes(groups) },
          { path: `${CONTRACTS_OUT}/plugin-runtime-plan-schemas.ts`, content: emitPlanSchemas(groups) },
        ];
  return [
    ...ofPlans,
    { path: `${CONTRACTS_OUT}/plugin-runtime.ts`, content: emitIndex() },
    { path: `${CONTRACTS_OUT}/plugin-runtime-types.ts`, content: emitTypes(groups) },
    { path: `${CONTRACTS_OUT}/plugin-runtime-schemas.ts`, content: emitSchemas(groups) },
    { path: `${CONTRACTS_OUT}/plugin-runtime-interfaces.ts`, content: emitInterfaces(model) },
    { path: `${CONTRACTS_OUT}/plugin-runtime-methods.ts`, content: emitMethodBase(model) },
    { path: `${CONTRACTS_OUT}/plugin-runtime-host-methods.ts`, content: emitMethods(model, "import") },
    { path: `${CONTRACTS_OUT}/plugin-runtime-guest-methods.ts`, content: emitMethods(model, "export") },
    { path: `${CONTRACTS_OUT}/plugin-runtime-types.test.ts`, content: emitTypesTest(model) },
    { path: `${SDK_OUT}/runtime-types.ts`, content: emitSdkTypes(model) },
  ];
}
