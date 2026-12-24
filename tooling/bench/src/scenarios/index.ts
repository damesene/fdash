import type { Scenario } from "../scenario.ts";
import { byteScenarios } from "./bytes.ts";
import { listingScenarios } from "./listing.ts";
import { manyJobsScenario } from "./many-jobs.ts";
import { transferScenarios } from "./transfers.ts";

/** Every scenario run against the main core instance, in order (cold start runs before, apart). */
export const SCENARIOS: readonly Scenario[] = [
  ...listingScenarios,
  ...transferScenarios,
  ...byteScenarios,
  manyJobsScenario,
];

export { runColdStart } from "./cold-start.ts";
export { runWorkerStart } from "./worker-start.ts";
