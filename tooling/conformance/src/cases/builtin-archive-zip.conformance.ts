import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeZip } from "@fdash-app/bench/zip-fixture";
import { DirectoryListingSchema, formatPathText, RootSchema, type VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { addBuiltinPlugin, PLUGIN_FORMS } from "../harness/builtin-plugin.ts";
import { useTestedCore } from "../harness/core.ts";
import { carryOut, copyInto, runCommand } from "../harness/plugins.ts";
import { change, inMedia, stopped, submit } from "../harness/requests.ts";

/** Larger than one piece of a stream (1 MiB) and than what waits on the link, and no two pieces are the same. */
const LARGE = Buffer.from(
  Array.from({ length: 6 << 20 }, (_, index) => (index ^ (index >> 11) ^ (index >> 19)) & 0xff),
);

/** The archive with another CRC-32 for its last file. */
function withWrongCrc(zip: Buffer): Buffer {
  const record = zip.lastIndexOf(Buffer.from("PK\x01\x02"));
  zip.writeUInt32LE(zip.readUInt32LE(record + 16) ^ 1, record + 16);
  return zip;
}

const entry = (name: string, content: Buffer) => ({ name, read: () => Promise.resolve(content) });

describe.each(PLUGIN_FORMS)("the zip plugin of fdash in %s", { timeout: 60_000 }, (form) => {
  const core = useTestedCore({
    plugins: true,
    shipped: true,
    async prepare({ plugins, media }) {
      await addBuiltinPlugin(plugins, "archive-zip", form);
      await writeZip(join(media, "inner.zip"), [entry("deep/large.bin", LARGE)]);
      const inner = await readFile(join(media, "inner.zip"));
      await writeZip(join(media, "outer.zip"), [
        entry("readme.txt", Buffer.from("R")),
        entry("sub/inner.zip", inner),
      ]);
      const damaged = join(media, "damaged.zip");
      await writeZip(damaged, [entry("sound.txt", Buffer.from("S")), entry("wrong.bin", LARGE)]);
      await writeFile(damaged, withWrongCrc(await readFile(damaged)));
    },
  });

  async function open(source: VfsPathDto): Promise<VfsPathDto> {
    const response = await change(core(), "POST", "/mounts", { source });
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return RootSchema.parse((JSON.parse(text) as { root: unknown }).root).path;
  }

  const ask = (route: string, path: VfsPathDto, headers = {}) =>
    core().request(`${route}?path=${encodeURIComponent(formatPathText(path))}`, { headers });

  async function namesIn(path: VfsPathDto): Promise<string[]> {
    const response = await ask("/fs/list", path);
    expect(response.status).toBe(200);
    return DirectoryListingSchema.parse(await response.json()).entries.map((item) => item.displayName);
  }

  it("opens an archive inside an archive and reads a file of it, whole and in part", async () => {
    const outer = await open(inMedia("outer.zip"));
    expect((await namesIn(outer)).sort()).toEqual(["readme.txt", "sub"]);
    const inner = await open({ ...outer, segments: ["sub", "inner.zip"] });
    expect(await namesIn({ ...inner, segments: ["deep"] })).toEqual(["large.bin"]);
    const large = { ...inner, segments: ["deep", "large.bin"] };
    const whole = await ask("/fs/content", large);
    expect(whole.status).toBe(200);
    expect(Buffer.from(await whole.arrayBuffer()).equals(LARGE)).toBe(true);
    const from = 5 << 20;
    const part = await ask("/fs/content", large, { range: `bytes=${from}-${from + 99}` });
    expect(part.status).toBe(206);
    expect(Buffer.from(await part.arrayBuffer()).equals(LARGE.subarray(from, from + 100))).toBe(true);
  });

  it("copies out of an archive inside an archive in a job", async () => {
    const outer = await open(inMedia("outer.zip"));
    const inner = await open({ ...outer, segments: ["sub", "inner.zip"] });
    await mkdir(join(core().media, "copied"));
    await copyInto(core(), { ...inner, segments: ["deep"] }, "copied");
    expect((await readFile(join(core().media, "copied/deep/large.bin"))).equals(LARGE)).toBe(true);
  });

  it("unpacks in a job", async () => {
    const command = "archive-zip.unpack-to-folder";
    const { plan } = await runCommand(core(), "plan", command, [inMedia("inner.zip")], inMedia());
    await carryOut(core(), plan.id);
    expect((await readFile(join(core().media, "inner/deep/large.bin"))).equals(LARGE)).toBe(true);
  });

  it("leaves nothing of a file whose bytes are not those that were packed", async () => {
    const command = "archive-zip.unpack-to-folder";
    const { plan } = await runCommand(core(), "plan", command, [inMedia("damaged.zip")], inMedia());
    const job = await stopped(core(), (await submit(core(), plan.id)).id);
    expect(job).toMatchObject({ status: "failed" });
    expect(JSON.stringify(job)).toContain("CRC mismatch");
    expect(await readdir(join(core().media, "damaged"))).toEqual(["sound.txt"]);
  });
});
