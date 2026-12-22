import type { EntryName } from "./entry-name.ts";
import type { Operation } from "./operation.ts";
import type { Plan } from "./plan.ts";
import type { VfsPath } from "./vfs-path.ts";

/**
 * What a job does, as data (owner decision 2026-12-21): the core never sends a finished sentence
 * for a job, clients render the short form ("Copy · a.txt") and the long form
 * (`Copy "a.txt" to /work/dst`) from it in their own language. Plain values only: names are entry
 * names, the target a path; the only text is a plugin's own wording and the text of a job stored
 * before labels were structured.
 */

/** Most item names a label carries; with more items a client says how many there are. */
export const MAX_LABEL_NAMES = 2;

/** The items a job works on: the names of the first few and how many there are in all. */
export interface JobLabelItems {
  /** At most {@link MAX_LABEL_NAMES}, in the order given; all of them when `count` is that small. */
  readonly names: readonly EntryName[];
  readonly count: number;
}

export type JobLabel =
  /**
   * Copy or move `items`; `target` is the folder they go to, absent while a clipboard draft waits
   * for Start (a cut draft is a `move`).
   */
  | { readonly kind: "copy" | "move"; readonly items: JobLabelItems; readonly target?: VfsPath }
  | { readonly kind: "delete"; readonly items: JobLabelItems }
  /** Rename the one item in `items` to `newName`. */
  | { readonly kind: "rename"; readonly items: JobLabelItems; readonly newName: EntryName }
  /** Create the folders `items` (the first ones of a tree) in `target`. */
  | { readonly kind: "newFolder"; readonly items: JobLabelItems; readonly target: VfsPath }
  /**
   * A plugin's job: `title` is the plugin's wording (the title it gave its plan, task or waiting
   * job, else its command's title from the manifest); `items` the selection the command ran on
   * when the title does not name it.
   */
  | {
      readonly kind: "plugin";
      readonly pluginId: string;
      readonly commandId?: string;
      readonly title: string;
      readonly items?: JobLabelItems;
    }
  /**
   * Upload `items` (the files and folders chosen or dropped, by their top-level names) into
   * `target` (ADR-0029).
   */
  | { readonly kind: "upload"; readonly items: JobLabelItems; readonly target: VfsPath }
  /** Download `items` (one folder, or items of one folder) as one file `fileName` (ADR-0033). */
  | { readonly kind: "download"; readonly items: JobLabelItems; readonly fileName: EntryName }
  /** The text label of a job stored before labels were structured (schema 4 and older). */
  | { readonly kind: "text"; readonly text: string };

export type JobLabelKind = JobLabel["kind"];

/** The items of `paths`: the names of the first few (a root has none) and the count. */
export function labelItems(paths: readonly VfsPath[]): JobLabelItems {
  const names: EntryName[] = [];
  for (const path of paths) {
    if (names.length === MAX_LABEL_NAMES) break;
    if (path.name !== undefined) names.push(path.name);
  }
  return { names, count: paths.length };
}

/** A clipboard draft's label: what it holds, no target yet. */
export function draftLabel(mode: "copy" | "cut", sources: readonly VfsPath[]): JobLabel {
  return { kind: mode === "copy" ? "copy" : "move", items: labelItems(sources) };
}

/**
 * The label of a job that runs `plan`, from what the plan does: a plugin's plan by its title, a
 * core plan by its operations (all of one kind, as the core builds them). A plan of mixed
 * operations, which the core does not build, is labelled with its title.
 */
export function planLabel(plan: Plan): JobLabel {
  if (plan.origin.kind === "plugin") {
    return { kind: "plugin", pluginId: plan.origin.pluginId, title: plan.title };
  }
  const operations = plan.operations;
  const [first] = operations;
  if (first === undefined || operations.some((operation) => operation.type !== first.type)) {
    return { kind: "text", text: plan.title };
  }
  return coreLabel(first, operations) ?? { kind: "text", text: plan.title };
}

function coreLabel(first: Operation, operations: readonly Operation[]): JobLabel | undefined {
  switch (first.type) {
    case "copy":
    case "move": {
      const target = first.to.parent();
      const sources = operations.flatMap((operation) =>
        operation.type === "copy" || operation.type === "move" ? [operation.from] : [],
      );
      return { kind: first.type, items: labelItems(sources), ...(target === undefined ? {} : { target }) };
    }
    case "delete":
      return { kind: "delete", items: labelItems(paths(operations)) };
    case "rename":
      return operations.length === 1
        ? { kind: "rename", items: labelItems([first.path]), newName: first.newName }
        : undefined;
    case "mkdir": {
      const target = first.path.parent();
      return target === undefined
        ? undefined
        : { kind: "newFolder", items: labelItems(paths(operations)), target };
    }
    case "writeFile":
    case "pluginOperation":
      return undefined;
  }
}

function paths(operations: readonly Operation[]): VfsPath[] {
  return operations.flatMap((operation) =>
    operation.type === "delete" || operation.type === "mkdir" ? [operation.path] : [],
  );
}
