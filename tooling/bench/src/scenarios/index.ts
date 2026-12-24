import type { Scenario } from "../scenario.ts";
import { archiveScenarios } from "./archives.ts";
import { byteScenarios } from "./bytes.ts";
import { listingScenarios } from "./listing.ts";
import { manyJobsScenario } from "./many-jobs.ts";
import { pluginProcessScenarios } from "./plugin-processes.ts";
import { thumbnailScenario } from "./thumbnails.ts";
import { transferScenarios } from "./transfers.ts";

/** Every scenario run against the main core instance, in order (cold start runs before, apart). */
export const SCENARIOS: readonly Scenario[] = [
  ...listingScenarios,
  ...transferScenarios,
  ...byteScenarios,
  manyJobsScenario,
  // Last: they start and stop plugin processes, whose memory the scenarios before would show.
  thumbnailScenario,
  ...archiveScenarios,
  ...pluginProcessScenarios,
];

export { runColdStart } from "./cold-start.ts";
export { runWorkerStart } from "./worker-start.ts";
