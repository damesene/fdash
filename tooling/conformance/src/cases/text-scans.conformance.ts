import { appendFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { encodeQuery, formatPathText, routes, TextLinesItemSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { processesWith } from "../harness/processes.ts";
import { change, inMedia, refusal } from "../harness/requests.ts";
import { askLines, lineOf, textToken } from "../harness/text-scans.ts";

/** Some of them, so that a file has several steps of the index (64 KiB). */
const ROW = "a line of the log\n";
const ROWS = 20_000;

/** The core finds lines for the page of a plugin that shows only a part of a file (ADR-0051). */
describe("the lines of a large text", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    async prepare({ media }) {
      await writeFile(join(media, "big.log"), ROW.repeat(ROWS));
      await writeFile(join(media, "a.txt"), "one\r\ntwo\n\nfour");
      await writeFile(join(media, "wide.txt"), Buffer.from("\ufeffone\ntwo\n", "utf16le"));
      await writeFile(join(media, "a.arc"), JSON.stringify({ "in.txt": "x\ny\nz" }));
    },
  });
  const line = async (path: string, question: Record<string, string>) =>
    lineOf(await askLines(core(), await textToken(core(), path), question));

  it("are found by their number and by a place in them, in a file of many steps", async () => {
    const size = ROW.length * ROWS;
    const byte = ROW.length * 14_999;
    const all = { lines: ROWS, size };
    expect(await line("/media/big.log", { line: "15000" })).toMatchObject({ line: 15_000, byte, size });
    expect(await line("/media/big.log", { byte: String(byte + 5) })).toMatchObject({ line: 15_000, byte });
    const last = { line: ROWS, byte: size - ROW.length, ...all };
    expect(await line("/media/big.log", { line: "999999999" })).toEqual(last);
    expect(await line("/media/big.log", { byte: String(size) })).toEqual(last);
  });

  it("are counted by line feeds in every encoding", async () => {
    const whole = { lines: 4, size: 14 };
    expect(await line("/media/a.txt", { line: "2" })).toEqual({ line: 2, byte: 5, ...whole });
    expect(await line("/media/a.txt", { line: "3" })).toEqual({ line: 3, byte: 9, ...whole });
    expect(await line("/media/a.txt", { byte: "4" })).toEqual({ line: 1, byte: 0, ...whole });
    const wide = await line("/media/wide.txt", { line: "2", encoding: "utf-16le" });
    expect(wide).toEqual({ line: 2, byte: 10, lines: 2, size: 18 });
  });

  it("come as JSON lines that nothing on the way keeps back, for any origin", async () => {
    const token = await textToken(core(), "/media/a.txt");
    const response = await askLines(core(), token, { line: "2" }, { headers: { origin: "null" } });
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "application/x-ndjson",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
      "access-control-allow-origin": "*",
    });
    await response.text();
    const head = await askLines(core(), token, { line: "2" }, { method: "HEAD" });
    expect(head.status).toBe(200);
  });

  it("are found in a file in an archive", async () => {
    const mount = { source: inMedia("a.arc"), providerId: "archive.arc" };
    const path = formatPathText({ rootId: "media", mount, segments: ["in.txt"] });
    expect((await change(core(), "POST", "/mounts", { source: mount.source })).status).toBe(200);
    expect(await line(path, { line: "3" })).toEqual({ line: 3, byte: 4, lines: 3, size: 5 });
  });

  it.skipIf(process.platform === "win32")("are those of the file a link leads to", async () => {
    await symlink("a.txt", join(core().media, "link.txt"));
    expect(await line("/media/link.txt", { line: "4" })).toMatchObject({ byte: 10, lines: 4 });
  });

  it("are those of the file as it is now", async () => {
    const file = join(core().media, "grows.log");
    await writeFile(file, ROW.repeat(ROWS));
    const token = await textToken(core(), "/media/grows.log");
    const last = async () => lineOf(await askLines(core(), token, { line: "99999999" }));
    expect((await last()).lines).toBe(ROWS);
    await appendFile(file, "more\nand more");
    expect((await last()).lines).toBe(ROWS + 2);
    await writeFile(file, "all\nnew\n");
    expect(await last()).toEqual({ line: 2, byte: 4, lines: 2, size: 8 });
    await rm(file);
    await refusal(await askLines(core(), token, { line: "1" }), 404, "NOT_FOUND");
  });

  it("need a token of their own", async () => {
    const path = "/media/a.txt";
    const token = await textToken(core(), path);
    const content = await core().request(`/fs/cap${encodeQuery({ token })}`);
    await refusal(content, 403, "PERMISSION_DENIED");
    const file = await core().request(`/plugins/pages/file-url${encodeQuery({ path })}`);
    const { token: other } = (await file.json()) as { token: string };
    for (const wrong of [other, `${token}x`])
      await refusal(await askLines(core(), wrong, { line: "1" }), 403, "PERMISSION_DENIED");
    expect((await change(core(), "POST", "/plugins/pages/disable")).status).toBe(200);
    await refusal(await askLines(core(), token, { line: "1" }), 403, "PERMISSION_DENIED");
    expect((await change(core(), "POST", "/plugins/pages/enable")).status).toBe(200);
  });

  it.each([{}, { line: "1", byte: "1" }, { line: "0" }, { byte: "-1" }, { line: "1", encoding: "latin2" }])(
    "are not looked for when the question is not one: %j",
    async (question) => {
      const token = await textToken(core(), "/media/a.txt");
      await refusal(await askLines(core(), token, question), 400, "VALIDATION_ERROR");
    },
  );

  it("leave no job and no process behind", async () => {
    await line("/media/a.txt", { line: "2" });
    const jobs = routes.listJobs.response.parse(await (await core().request("/jobs")).json());
    expect(jobs.jobs).toEqual([]);
    await expect.poll(() => processesWith("--fdash-job=scan-"), { timeout: 10_000 }).toEqual([]);
  });

  it("are told with the schema of the contract", async () => {
    const response = await askLines(core(), await textToken(core(), "/media/a.txt"), { line: "1" });
    for (const text of (await response.text()).trimEnd().split("\n"))
      expect(TextLinesItemSchema.parse(JSON.parse(text))).toEqual(JSON.parse(text));
  });
});
