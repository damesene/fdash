import { chmod, link, mkdir, open, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PlanSchema, type VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { at, editOf, propose, sendPlan, submitOperations } from "../harness/operations.ts";
import { addPlugin, carryOut, PLUGIN_RUNTIMES, runCommand } from "../harness/plugins.ts";
import { change, getJob, inMedia, refusal, stopped, succeeded } from "../harness/requests.ts";

const SONG = "<old title> and the music";
const RETAGGED = "<new title> and the music";
/** Root may write to everything. */
const isRoot = process.getuid?.() === 0;

/** A plugin changes a part of a file by a plan, and the core makes the new file (ADR-0049). */
describe.each(PLUGIN_RUNTIMES)("the title that a plugin in %s changes", (runtime) => {
  const core = useTestedCore({
    plugins: true,
    prepare: ({ plugins }) =>
      addPlugin(plugins, "twin", runtime, { commands: ["start-retag"], uses: ["plan.edit"] }),
  });

  it("is shown before anything happens, and is the only thing that changes", async () => {
    const [song, second] = ["a.song", "b.song"].map((name) => join(core().media, name)) as [string, string];
    for (const file of [song, second]) await writeFile(file, SONG);
    const files = ["a.song", "b.song"].map((name) => inMedia(name));
    const { job } = await runCommand(core(), "task", "twin.start-retag", files);
    const { result, error } = await stopped(core(), job.id);
    expect(error).toBeUndefined();
    const plan = PlanSchema.parse(await (await core().request(`/plans/${result?.planId}`)).json());
    expect(plan.requiresConfirmation).toBe(true);
    expect(plan.operations).toHaveLength(2);
    expect(plan.operations[0]).toMatchObject({
      type: "writeFile",
      path: inMedia("a.song"),
      size: RETAGGED.length,
      edit: {
        oldSize: SONG.length,
        newBytes: "new title".length,
        bytesToWrite: RETAGGED.length,
        hardLinks: 1,
        takesFrom: [],
        changes: [{ label: "Title", before: "old title", after: "new title" }],
        keepsTime: false,
      },
    });
    expect(await readFile(song, "utf8")).toBe(SONG);
    const done = await carryOut(core(), plan.id);
    expect(done.result?.warnings ?? []).toEqual([]);
    for (const file of [song, second]) expect(await readFile(file, "utf8")).toBe(RETAGGED);
    expect((await readdir(core().media)).sort()).toEqual(["a.song", "b.song"]);
  });
});

describe("the edit of a file", () => {
  const core = useTestedCore({ plugins: true, roots: [{ id: "media" }, { id: "films", readOnly: true }] });
  let count = 0;

  /** A folder of its own with a song and one after it, and the edits of both. */
  async function songs() {
    count += 1;
    const name = `songs${count}`;
    const folder = join(core().media, name);
    await mkdir(folder);
    const songWithEdit = async (song: string) => {
      await writeFile(join(folder, song), `old ${song}`);
      return editOf(join(folder, song), at("media", name, song), 3, "NEW");
    };
    const edits = [await songWithEdit("1.song"), await songWithEdit("2.song")] as const;
    const contentOf = (song: string) => readFile(join(folder, song), "utf8");
    return { name, folder, first: join(folder, "1.song"), edits, contentOf };
  }

  /** The first file stays with one warning that says why, the second is edited, and nothing else is there. */
  async function firstIsLeft({ edits, folder, contentOf }: Awaited<ReturnType<typeof songs>>, why: RegExp) {
    const before = await readdir(folder);
    const job = await stopped(core(), (await submitOperations(core(), edits)).id);
    succeeded(job);
    expect(job.result?.itemsSkipped).toBe(1);
    expect(job.result?.warnings).toHaveLength(1);
    expect(job.result?.warnings?.[0]).toMatch(why);
    expect(await contentOf("2.song")).toBe("NEW 2.song");
    expect(await readdir(folder)).toEqual(before);
  }

  it("leaves a file that changed after the plugin read it, and edits the next one", async () => {
    const made = await songs();
    await writeFile(made.first, "somebody else's");
    await firstIsLeft(made, /not the file the plan was made for/);
    expect(await made.contentOf("1.song")).toBe("somebody else's");
  });

  it("leaves a file that is gone", async () => {
    const made = await songs();
    const { id } = await propose(core(), made.edits, "ask");
    await rm(made.first);
    const response = await change(core(), "POST", "/jobs", { planId: id });
    const job = await stopped(core(), ((await response.json()) as { id: string }).id);
    succeeded(job);
    expect(job.result?.warnings?.[0]).toMatch(/not there any more/);
    expect(await readdir(made.folder)).toEqual(["2.song"]);
    expect(await made.contentOf("2.song")).toBe("NEW 2.song");
  });

  it("leaves a file that a program has open to write", async () => {
    const made = await songs();
    const held = await open(made.first, "r+");
    try {
      await firstIsLeft(made, /another program uses it/);
      expect(await made.contentOf("1.song")).toBe("old 1.song");
    } finally {
      await held.close();
    }
  });

  it("leaves a read-only file", async () => {
    const made = await songs();
    await chmod(made.first, 0o444);
    await firstIsLeft(made, /read-only/);
    expect(await made.contentOf("1.song")).toBe("old 1.song");
    await chmod(made.first, 0o644);
  });

  it.skipIf(process.platform === "win32" || isRoot)("leaves the files of a read-only folder", async () => {
    const made = await songs();
    await chmod(made.folder, 0o555);
    const job = await stopped(core(), (await submitOperations(core(), made.edits)).id);
    await chmod(made.folder, 0o755);
    succeeded(job);
    expect(job.result?.warnings).toHaveLength(2);
    expect(await made.contentOf("1.song")).toBe("old 1.song");
  });

  it("is refused in a read-only root, through a link and in a file opened as a folder", async () => {
    const { name, folder, first, edits } = await songs();
    const [edit] = edits;
    const refused = async (path: VfsPathDto, code: string) => {
      const error = await refusal(await sendPlan(core(), [{ ...edit, path }]), 400, "VALIDATION_ERROR");
      expect(error.details?.issues).toContainEqual(expect.objectContaining({ operationIndex: 0, code }));
    };
    await writeFile(join(core().root("films"), "1.song"), "old 1.song");
    await refused(at("films", "1.song"), "ROOT_READ_ONLY");
    await writeFile(join(folder, "a.arc"), JSON.stringify({ "1.song": "old 1.song" }));
    const mount = { providerId: "archive.arc", source: at("media", name, "a.arc") };
    await refused({ ...at("media", "1.song"), mount }, "ROOT_READ_ONLY");
    if (process.platform === "win32") return;
    await symlink(first, join(folder, "link.song"));
    const linked = { ...edit, path: at("media", name, "link.song") };
    await refusal(await sendPlan(core(), [linked]), 400, "VALIDATION_ERROR");
    expect(await readFile(first, "utf8")).toBe("old 1.song");
  });

  it("separates a file from its other names only when the user says so", async () => {
    const made = await songs();
    await link(made.first, join(made.folder, "other name"));
    const plan = await propose(core(), made.edits, "ask");
    expect(plan.operations[0]).toMatchObject({ edit: { hardLinks: 2 } });
    await firstIsLeft(made, /hard links/);
    expect(await made.contentOf("1.song")).toBe("old 1.song");

    const body = { planId: plan.id, separateHardLinks: [0], excludedOperations: [1] };
    const response = await change(core(), "POST", "/jobs", body);
    expect(response.status).toBe(200);
    succeeded(await stopped(core(), ((await response.json()) as { id: string }).id));
    expect(await made.contentOf("1.song")).toBe("NEW 1.song");
    expect(await made.contentOf("other name")).toBe("old 1.song");
  });

  it("does one of two jobs that change the same file", async () => {
    const { edits, contentOf } = await songs();
    const [first] = edits;
    const jobs = await Promise.all(
      ["ONE", "TWO"].map((text) => submitOperations(core(), [{ ...first, text }])),
    );
    const ended = await Promise.all(jobs.map(({ id }) => stopped(core(), id)));
    for (const job of ended) succeeded(job);
    const edited = ended.filter(({ result }) => result?.warnings === undefined);
    expect(edited).toHaveLength(1);
    const winner = ended.findIndex(({ result }) => result?.warnings === undefined);
    expect(await contentOf("1.song")).toBe(`${["ONE", "TWO"][winner]} 1.song`);
  });

  it("keeps the mode of the file, also when a plan writes it anew", async () => {
    const { name, first } = await songs();
    if (process.platform !== "win32") await chmod(first, 0o640);
    const { mode } = await stat(first);
    const written = { type: "writeFile", path: at("media", name, "1.song"), text: "anew" } as const;
    const { id } = await submitOperations(core(), [written], "overwrite");
    succeeded(await stopped(core(), id));
    expect((await getJob(core(), id)).result?.warnings ?? []).toEqual([]);
    expect(await readFile(first, "utf8")).toBe("anew");
    expect((await stat(first)).mode).toBe(mode);
  });

  it.skipIf(process.platform !== "linux")("changes a file whose name is no text", async () => {
    const { folder, name: inFolder } = await songs();
    const name = Buffer.concat([Buffer.from(`${folder}/`), Buffer.from([0x66, 0xff, 0x2e])]);
    await writeFile(name, "old name");
    const operation = await editOf(name, { rootId: "media", segments: [] }, 3, "NEW");
    const segments = [inFolder, { bytes: Buffer.from([0x66, 0xff, 0x2e]).toString("base64") }];
    const path = { rootId: "media", segments };
    succeeded(await stopped(core(), (await submitOperations(core(), [{ ...operation, path }])).id));
    expect(await readFile(name, "utf8")).toBe("NEW name");
  });
});
