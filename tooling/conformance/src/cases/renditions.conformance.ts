import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type RenditionHintDto, routes } from "@fdash-app/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { change, inMedia, refusal } from "../harness/requests.ts";

describe("a rendition", { timeout: 60_000 }, () => {
  const core = useTestedCore({ plugins: true });
  const write = (name: string, content: string) => writeFile(join(core().media, name), content);

  async function hintOf(name: string, more: object = {}): Promise<RenditionHintDto | undefined> {
    const items = [{ path: inMedia(name), rendition: true, ...more }];
    const response = await change(core(), "POST", "/fs/hints", { items, edge: 100 });
    expect(response.status).toBe(200);
    return routes.fileHints.response.parse(await response.json()).items[0]?.rendition;
  }

  const read = (token: string | undefined) =>
    core().request(`/fs/rendition?token=${encodeURIComponent(token ?? "")}`);

  beforeAll(async () => {
    await write("red.dot", "red");
    await write("facts.dot", "facts");
    await write("broken.dot", "broken");
    await write("crash.dot", "crash");
    await write("plain.txt", "plain");
  });

  it("is made when it is read, and known afterwards", async () => {
    const available = await hintOf("red.dot");
    expect(available).toEqual({ state: "available", edge: 128, token: expect.any(String) as string });
    const image = await read(available?.token);
    expect([image.status, await image.text()]).toEqual([200, "red at 128"]);
    expect(Object.fromEntries(image.headers)).toMatchObject({
      "content-type": "image/png",
      "cache-control": expect.stringMatching(/max-age=\d+, immutable/) as string,
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff",
      "x-fdash-rendition-size": "128x1",
    });
    expect(await hintOf("red.dot")).toEqual({
      state: "ready",
      edge: 128,
      token: available?.token,
      placeholder: { format: "test", value: "red" },
      pixelSize: { width: 4000, height: 3000 },
    });
  });

  it("is made at once for the facts of a file", async () => {
    expect(await hintOf("facts.dot", { facts: true })).toMatchObject({
      placeholder: { format: "test", value: "facts" },
      pixelSize: { width: 4000, height: 3000 },
    });
  });

  it("does not exist without a plugin for the file", async () => {
    expect(await hintOf("plain.txt")).toEqual({ state: "none" });
  });

  it("that cannot be made is remembered as such", async () => {
    const hint = await hintOf("broken.dot");
    await refusal(await read(hint?.token), 501, "UNSUPPORTED");
    expect((await hintOf("broken.dot"))?.state).toBe("failed");
  });

  it("whose plugin crashes fails alone", async () => {
    const crashed = await read((await hintOf("crash.dot"))?.token);
    expect(crashed.ok).toBe(false);
    await write("after.dot", "after");
    const { token } = (await hintOf("after.dot")) ?? {};
    await expect.poll(async () => (await read(token)).status, { timeout: 15_000 }).toBe(200);
  });

  it("is not given for a foreign token or a changed file", async () => {
    await refusal(await read("made.up"), 403, "PERMISSION_DENIED");
    await write("changing.dot", "one");
    const hint = await hintOf("changing.dot");
    await write("changing.dot", "another");
    await refusal(await read(hint?.token), 404, "NOT_FOUND");
  });
});
