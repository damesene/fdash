import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestedCore } from "./core.ts";

/** What an item looked like when the job took it or had made it. */
export interface RecordedMark {
  readonly kind: string;
  readonly size?: number;
  readonly mtimeMs: number;
  readonly identity?: string;
}

interface RecordedEnd {
  readonly ref: string;
  readonly status: string;
  readonly target: string | null;
  /** How the item got there: `renamed`, `copied` or, for a folder gone through, `walked`. */
  readonly ending: string | null;
  readonly intent?: { readonly source: RecordedMark; readonly replaced?: true };
  readonly made?: RecordedMark;
}

interface RecordedFolder {
  readonly path: string;
  /** Absent when the job removed the folder. */
  readonly made?: RecordedMark;
}

export interface UndoRecords {
  readonly steps: readonly RecordedEnd[];
  readonly folders: readonly RecordedFolder[];
}

/**
 * What a job keeps for a later undo (ADR-0055). No route shows it yet, so this is the one place of the suite that
 * looks into the database of a core, and it only reads.
 */
export function undoRecordsOf(core: TestedCore, jobId: string): UndoRecords {
  const database = new DatabaseSync(join(core.config, "fdash.db"), { readOnly: true });
  try {
    const steps = database
      .prepare(
        "SELECT ref, status, target, ending, intent_json AS intent, made_json AS made FROM job_steps WHERE job_id = ? ORDER BY ref",
      )
      .all(jobId);
    const folders = database
      .prepare(
        "SELECT path, made_json AS made FROM job_folders WHERE job_id = ? ORDER BY operation_index, path",
      )
      .all(jobId);
    return {
      steps: steps.map(({ intent, made, ...step }) => ({
        ...(step as Omit<RecordedEnd, "intent" | "made">),
        ...parsed("intent", intent),
        ...parsed("made", made),
      })),
      folders: folders.map(({ path, made }) => ({ path: String(path), ...parsed("made", made) })),
    };
  } finally {
    database.close();
  }
}

const parsed = (key: "intent" | "made", text: unknown): object =>
  typeof text === "string" ? { [key]: JSON.parse(text) as unknown } : {};
