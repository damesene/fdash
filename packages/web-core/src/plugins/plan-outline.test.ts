import type { OperationDto, PlanDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { isPlanRowIn, type PlanChange, planFilters, planRows } from "./plan-outline.ts";

type Values = Readonly<Record<string, string>>;
type Edit = NonNullable<Extract<OperationDto, { type: "writeFile" }>["edit"]>;

const edited = (path: string, values: Values, more: Partial<Edit> = {}): OperationDto => ({
  type: "writeFile",
  path: { rootId: "media", segments: path.split("/") },
  ...{ size: 1, sha256: "0".repeat(64) },
  edit: {
    ...{ oldSize: 1, newBytes: 1, bytesToWrite: 1, hardLinks: 1, takesFrom: [], keepsTime: false },
    changes: Object.entries(values).map(([label, after]) => ({ label, after })),
    ...more,
  },
});
const planOf = (operations: readonly OperationDto[]): PlanDto => ({
  ...{ id: "p", title: "Tags", origin: { kind: "core" }, conflictPolicy: "skip", requiresConfirmation: true },
  operations: [...operations],
});
const said = (changes: readonly PlanChange[]) => changes.map(({ label, after }) => `${label} ${after}`);
const songs = (count: number, album: Values, folder = "tape") =>
  Array.from({ length: count }, (_, at) => edited(`${folder}/${at}.mp3`, { Title: `Song ${at}`, ...album }));
/** The groups in order, each with what it says once and how many files it has. */
const groups = (plan: PlanDto) =>
  [...new Set(planRows(plan).map((row) => row.group))].map((group) => [
    group?.count,
    ...(group?.common ?? []).map(({ count, changes }) => [count, ...said(changes)]),
  ]);

describe("the rows of a plan", () => {
  it("say once what the files of a folder have in common, and in the row what is its own", () => {
    const plan = planOf(songs(12, { Album: "Three", Year: "1991" }));
    expect(groups(plan)).toEqual([[12, [12, "Album Three", "Year 1991"]]]);
    const rows = planRows(plan);
    expect(rows.map((row) => said(row.own))).toEqual(rows.map((_, at) => [`Title Song ${at}`]));
    expect(planFilters(plan, rows)).toEqual([]);
  });

  it("mark the one file among hundreds that differs, also when it only had another value before", () => {
    const wrong = [
      edited("tape/400.mp3", { Title: "Song", Album: "Three", Year: "1919" }),
      edited("tape/401.mp3", {}, { changes: [{ label: "Year", before: "1990", after: "1991" }] }),
    ];
    const plan = planOf([...songs(400, { Album: "Three", Year: "1991" }), ...wrong]);
    const rows = planRows(plan);
    expect(groups(plan)).toEqual([[402, [401, "Album Three"], [400, "Year 1991"]]]);
    expect(planFilters(plan, rows)).toEqual([{ id: "differs", count: 2 }]);
    const [other, before] = rows.filter((row) => isPlanRowIn(plan, row, "differs"));
    expect([other?.index, said(other?.differing ?? [])]).toEqual([400, ["Year 1919"]]);
    expect([before?.index, before?.lacking]).toEqual([401, ["Album"]]);
  });

  it("part a folder that holds several albums, and keep one song of a wrong year in its album", () => {
    const [one, two] = [songs(6, { Album: "One", Year: "1971" }), songs(6, { Album: "Two", Year: "1982" })];
    const wrong = edited("tape/x.mp3", { Title: "X", Album: "Two", Year: "1928" });
    const mixed = one.flatMap((song, at) => [song, two[at] ?? song]);
    const plan = planOf([...mixed, wrong]);
    expect(groups(plan)).toEqual([
      [6, [6, "Album One", "Year 1971"]],
      [7, [7, "Album Two"], [6, "Year 1982"]],
    ]);
    expect(planRows(plan).at(-1)).toMatchObject({ index: 12, differing: [{ after: "1928" }] });
  });

  it("mark a single file with a value of its own beside whole albums in one folder", () => {
    const albums = ["One", "Two", "Three"].flatMap((Album) => songs(12, { Album }));
    const plan = planOf([...albums, edited("tape/x.mp3", { Title: "X", Album: "Tow" })]);
    const rows = planRows(plan);
    expect(planFilters(plan, rows)).toEqual([{ id: "differs", count: 1 }]);
    expect(rows.at(-1)).toMatchObject({ index: 36, differing: [{ after: "Tow" }], own: [{ after: "X" }] });
  });

  it("lose nothing: every change of a file stands in its row or in its group", () => {
    const values = ["a", "b", "c"];
    const operations = Array.from({ length: 200 }, (_, at) =>
      edited(`${at % 3}/${at}`, {
        ...{ One: values[at % 2] ?? "", Two: values[(at * 7) % 3] ?? "" },
        ...(at % 5 === 0 ? {} : { Three: values[at % 11] ?? "x" }),
      }),
    );
    const plan = planOf(operations);
    const rows = planRows(plan);
    expect(rows.map((row) => row.index).sort((a, b) => a - b)).toEqual(operations.map((_, at) => at));
    for (const row of rows) {
      const operation = operations[row.index];
      const changes = operation?.type === "writeFile" ? (operation.edit?.changes ?? []) : [];
      const own = [...row.own, ...row.differing];
      const common = row.group?.common.flatMap((each) => each.changes) ?? [];
      for (const change of changes) expect([...own, ...common]).toContainEqual(change);
      // And what the group says of a file that it is not true of, the row takes back.
      const labels = [...row.lacking, ...row.differing.map((change) => change.label)];
      for (const change of common)
        expect(labels.includes(change.label)).toBe(!said(changes).includes(said([change])[0] ?? ""));
    }
  });

  it("count what needs a look, and say it once only when it holds for all files", () => {
    const cover = [{ rootId: "media", segments: ["cover.jpg"] }];
    const plan = planOf([
      edited("a/1", { Year: "1" }, { takesFrom: cover, keepsTime: true, hardLinks: 2 }),
      edited("a/2", { Year: "1" }, { takesFrom: cover, hardLinks: 2 }),
      edited("b/1", {}),
      edited("b/2", { Year: "1" }, { takesFrom: cover }),
      edited("b/3", { Year: "1" }, { takesFrom: [{ rootId: "media", segments: ["other.jpg"] }] }),
    ]);
    const rows = planRows(plan);
    expect(rows.map((row) => [row.group?.notices, row.notices])).toEqual([
      [["takesFrom"], ["links", "keepsTime"]],
      [["takesFrom"], ["links"]],
      [[], ["silent"]],
      [[], ["takesFrom"]],
      [[], ["takesFrom"]],
    ]);
    expect(planFilters(plan, rows).map(({ id, count }) => `${id} ${count}`)).toEqual([
      ...["links 2", "silent 1", "takesFrom 4", "keepsTime 1"],
    ]);
  });

  it("keep other operations in their places and let a longer plan be looked at by kind", () => {
    const remove = (name: string): OperationDto => ({
      type: "delete",
      path: { rootId: "media", segments: [name] },
    });
    const mkdir: OperationDto = { type: "mkdir", path: { rootId: "media", segments: ["new"] } };
    const short = planOf([remove("0"), mkdir, remove("1")]);
    expect(planRows(short).map((row) => [row.index, row.group])).toEqual(
      [0, 1, 2].map((at) => [at, undefined]),
    );
    expect(planFilters(short, planRows(short))).toEqual([]);
    const long = planOf([mkdir, ...Array.from({ length: 10 }, (_, at) => remove(`${at}`))]);
    const rows = planRows(long);
    expect(planFilters(long, rows)).toEqual([
      { id: "mkdir", count: 1 },
      { id: "delete", count: 10 },
    ]);
    expect(rows.filter((row) => isPlanRowIn(long, row, "mkdir")).map((row) => row.index)).toEqual([0]);
  });
});
