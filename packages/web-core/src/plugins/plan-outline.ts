import type { FileEditSummaryDto, OperationDto, PlanDto, VfsPathDto } from "@fdash-app/contracts";
import { editOf } from "./plan-edits.ts";

/** One change in the words of the plugin. */
export type PlanChange = FileEditSummaryDto["changes"][number];

/** What a user has to know of an edit besides what changes. */
export type PlanNotice = "links" | "takesFrom" | "keepsTime" | "silent";

/** Files of one folder that change alike. */
export interface PlanGroup {
  readonly folder: VfsPathDto;
  /** How many files it has. */
  readonly count: number;
  /** What most of its files have in common, said once: `count` files have these `changes`. Most files first. */
  readonly common: readonly { readonly count: number; readonly changes: readonly PlanChange[] }[];
  /** What is to know of every file of it. */
  readonly notices: readonly PlanNotice[];
}

/** One operation of a plan as a row. */
export interface PlanRow {
  /** Its place in the plan. */
  readonly index: number;
  /** Only an edit has one, and what follows. */
  readonly group?: PlanGroup;
  /** Changes that are others than those of most files of the group. */
  readonly differing: readonly PlanChange[];
  /** The other changes that the group does not say. */
  readonly own: readonly PlanChange[];
  /** Labels of what most files of the group change and this one does not. */
  readonly lacking: readonly string[];
  /** What the group does not say of all its files. Hard links always stand at their file. */
  readonly notices: readonly PlanNotice[];
}

/** What the rows can be narrowed to. */
export type PlanFilterId = "differs" | PlanNotice | OperationDto["type"] | "editFile";

export interface PlanFilter {
  readonly id: PlanFilterId;
  readonly count: number;
}

interface Edited {
  readonly index: number;
  readonly path: VfsPathDto;
  readonly changes: readonly PlanChange[];
  readonly notices: readonly PlanNotice[];
  /** Of the files whose bytes go in. */
  readonly takesFrom: string;
}

/** Plans up to this length can be seen without choosing kinds of operations. */
const SHORT_PLAN = 10;

const keyOf = ({ label, before, after }: PlanChange) =>
  JSON.stringify([label, before ?? null, after ?? null]);

/**
 * The rows of a plan's preview. Edits are gathered by folder, and within a folder by the change that lets the most
 * be said once (the album, where one folder holds the songs of several); other operations keep their places. Nothing
 * is left out: what a group does not say stands in the row, and what is not as in most files of the group is marked.
 */
export function planRows(plan: PlanDto): readonly PlanRow[] {
  const folders = new Map<string, Edited[]>();
  const places: (number | Edited[])[] = [];
  for (const [index, operation] of plan.operations.entries()) {
    const edit = editOf(operation);
    if (edit === undefined || operation.type !== "writeFile") {
      places.push(index);
      continue;
    }
    const { path } = operation;
    const folder = JSON.stringify([path.rootId, path.mount ?? null, path.segments.slice(0, -1)]);
    const takesFrom = JSON.stringify(edit.takesFrom);
    const edited = { index, path, changes: edit.changes, notices: noticesOf(edit), takesFrom };
    const files = folders.get(folder);
    if (files !== undefined) files.push(edited);
    else {
      const first = [edited];
      folders.set(folder, first);
      places.push(first);
    }
  }
  return places.flatMap((place) =>
    typeof place === "number"
      ? [{ index: place, differing: [], own: [], lacking: [], notices: [] }]
      : partsOf(place).flatMap(rowsOf),
  );
}

function noticesOf(edit: FileEditSummaryDto): PlanNotice[] {
  const notices: PlanNotice[] = [];
  if ((edit.hardLinks ?? 1) > 1) notices.push("links");
  if (edit.takesFrom.length > 0) notices.push("takesFrom");
  if (edit.keepsTime) notices.push("keepsTime");
  if (edit.changes.length === 0) notices.push("silent");
  return notices;
}

/** The changes that more than half of the files have, with how many have them. */
function commonOf(files: readonly Edited[]): ReadonlyMap<string, readonly [PlanChange, number]> {
  const counts = new Map<string, readonly [PlanChange, number]>();
  for (const { changes } of files)
    for (const [key, change] of new Map(changes.map((each) => [keyOf(each), each])))
      counts.set(key, [change, (counts.get(key)?.[1] ?? 0) + 1]);
  return new Map([...counts].filter(([, [, count]]) => count > 1 && count * 2 > files.length));
}

/** How many times something needs not be said again when these files are one group. */
function saved(files: readonly Edited[]): number {
  let sum = -1;
  for (const [, count] of commonOf(files).values()) sum += count - 1;
  return sum;
}

/** Files to say something of once; `label`: what tells them from the other files of their folder. */
interface Part {
  readonly files: readonly Edited[];
  readonly label?: string;
}

/** The files of a folder, or parts of them that have the same value of one label, when more is said once then. */
function partsOf(files: readonly Edited[]): readonly Part[] {
  let best: readonly Part[] = [{ files }];
  let most = saved(files);
  const labels = new Map<string, number>();
  for (const { changes } of files)
    for (const label of new Set(changes.map((change) => change.label)))
      labels.set(label, (labels.get(label) ?? 0) + 1);
  for (const [label, count] of labels) {
    // One that few files change would not tell the others apart.
    if (count * 2 < files.length) continue;
    const parts = new Map<string, Edited[]>();
    for (const file of files) {
      const key = file.changes
        .filter((change) => change.label === label)
        .map(keyOf)
        .join();
      const part = parts.get(key);
      if (part === undefined) parts.set(key, [file]);
      else part.push(file);
    }
    const sum = [...parts.values()].reduce((total, part) => total + saved(part), 0);
    if (sum > most) [best, most] = [[...parts.values()].map((part) => ({ files: part, label })), sum];
  }
  return best;
}

function rowsOf({ files, label }: Part): readonly PlanRow[] {
  const [first] = files;
  if (first === undefined) return [];
  const common = commonOf(files);
  const byCount = new Map<number, PlanChange[]>();
  for (const [change, count] of common.values()) byCount.set(count, [...(byCount.get(count) ?? []), change]);
  const said = new Set([...common.values()].map(([change]) => change.label));
  // A single file with a value of its own, where the others come in groups: a loose one or a misspelt value.
  if (files.length === 1 && label !== undefined) said.add(label);
  const isAlike = (file: Edited, notice: PlanNotice) =>
    file.notices.includes(notice) && (notice !== "takesFrom" || file.takesFrom === first.takesFrom);
  const notices = first.notices.filter(
    (notice) => files.length > 1 && notice !== "links" && files.every((file) => isAlike(file, notice)),
  );
  const { rootId, mount, segments } = first.path;
  const group: PlanGroup = {
    folder: { rootId, ...(mount === undefined ? {} : { mount }), segments: segments.slice(0, -1) },
    count: files.length,
    common: [...byCount]
      .sort(([one], [other]) => other - one)
      .map(([count, changes]) => ({ count, changes })),
    notices,
  };
  return files.map((file) => {
    const rest = file.changes.filter((change) => !common.has(keyOf(change)));
    const labels = new Set(file.changes.map((change) => change.label));
    return {
      index: file.index,
      group,
      differing: rest.filter((change) => said.has(change.label)),
      own: rest.filter((change) => !said.has(change.label)),
      lacking: [...said].filter((label) => !labels.has(label)),
      notices: file.notices.filter((notice) => !notices.includes(notice)),
    };
  });
}

/** Whether a row belongs to what the filter asks for. */
export function isPlanRowIn(plan: PlanDto, row: PlanRow, filter: PlanFilterId): boolean {
  switch (filter) {
    case "differs":
      return row.differing.length > 0;
    case "links":
    case "takesFrom":
    case "keepsTime":
    case "silent":
      return row.notices.includes(filter) || row.group?.notices.includes(filter) === true;
    default:
      return kindOf(plan.operations[row.index]) === filter;
  }
}

const kindOf = (operation: OperationDto | undefined) =>
  editOf(operation) === undefined ? operation?.type : "editFile";

const TO_CHECK = ["links", "differs", "silent", "takesFrom", "keepsTime"] as const;

/** What to look at first, then, in a longer plan, the kinds of its operations. Only those that some rows have. */
export function planFilters(plan: PlanDto, rows: readonly PlanRow[]): readonly PlanFilter[] {
  const checks = TO_CHECK.map((id) => ({
    id,
    count: rows.filter((row) => isPlanRowIn(plan, row, id)).length,
  })).filter(({ count }) => count > 0);
  const kinds = new Map<PlanFilterId, number>();
  for (const operation of plan.operations) {
    const kind = kindOf(operation) ?? operation.type;
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  if (rows.length <= SHORT_PLAN || kinds.size === 1) return checks;
  return [...checks, ...[...kinds].map(([id, count]) => ({ id, count }))];
}
