import { contentHash, type TreeFile } from "./content-hash.ts";
import { CORE_IGNORES, CORE_JOBS, gatedJobs, type System } from "./gated-jobs.ts";
import { type Images, recordKey, recordName } from "./records.ts";

/** An entry of a job's matrix as the workflow reads it. */
interface MatrixEntry {
  readonly id: string;
  readonly name: string;
  readonly system: System;
  readonly runner: string;
  /** What `.github/actions/record-pass` records after the steps. */
  readonly pass: string;
  readonly [setting: string]: string;
}

export interface Plan {
  /** Whether everything runs, built from nothing. */
  readonly full: boolean;
  /** The parts to run, for every gated job. */
  readonly jobs: Readonly<Record<string, readonly MatrixEntry[]>>;
  /** Whether a job needs the core of that system. */
  readonly core: Readonly<Record<System, boolean>>;
  /** Names what is built from this content; the jobs that build it add the image. */
  readonly coreContent: string;
  /** The records because of which the other parts are left out, by the part. */
  readonly passed: Readonly<Record<string, string>>;
}

const RUNNERS: Readonly<Record<System, string>> = { Linux: "ubuntu-latest", Windows: "windows-latest" };

export interface RunEvent {
  readonly name: string;
  readonly ref: string;
}

/** Before a release nothing that ran earlier counts: on `main`, and when somebody starts the workflow by hand. */
export const isFull = ({ name, ref }: RunEvent): boolean =>
  name === "workflow_dispatch" || ref === "refs/heads/main" || ref.startsWith("refs/tags/");

/** Plans a run. `hasPassed` answers whether somebody trusted left the record; a full run never asks. */
export async function makePlan(
  tree: readonly TreeFile[],
  images: Images,
  event: RunEvent,
  hasPassed: (key: string) => Promise<boolean>,
): Promise<Plan> {
  const full = isFull(event);
  const passed: Record<string, string> = {};
  const core = { Linux: false, Windows: false };
  const planned = gatedJobs.map(async ([id, { ignores, parts, usesCore }]) => {
    const hash = contentHash(tree, ignores);
    const entries = parts.map(async (part): Promise<readonly MatrixEntry[]> => {
      const pass = recordName(part.id, hash);
      const key = recordKey(pass, images[part.system]);
      if (!full && (await hasPassed(key))) {
        passed[part.id] = key;
        return [];
      }
      if (usesCore) core[part.system] = true;
      const { system, name } = part;
      return [{ ...part.settings, id: part.id, name, system, runner: RUNNERS[system], pass }];
    });
    return [id, (await Promise.all(entries)).flat()] as const;
  });
  const jobs = Object.fromEntries(await Promise.all(planned));
  return { full, jobs, core, coreContent: contentHash(tree, CORE_IGNORES), passed };
}

/** The plan as the page of the run shows it. */
export function planSummary({ full, jobs, core, passed }: Plan): string {
  const built = Object.entries(CORE_JOBS).filter(([system]) => core[system as System]);
  const rows = gatedJobs.flatMap(([id, { parts }]) =>
    parts.map((part) => {
      const runs = jobs[id]?.some((entry) => entry.id === part.id);
      return `| ${id} (${part.name}) | ${runs ? "runs" : `passed before: \`${passed[part.id] ?? ""}\``} |`;
    }),
  );
  return [
    full ? "Everything runs, built from nothing." : "What passed before with the same content is left out.",
    `The core is built or fetched for: ${built.map(([system]) => system).join(", ") || "nobody"}.`,
    "",
    "| Job | This run |",
    "| --- | --- |",
    ...rows,
    "",
  ].join("\n");
}
