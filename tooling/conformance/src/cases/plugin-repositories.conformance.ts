import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { StagedPluginSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { startTestedCore } from "../harness/core.ts";
import { coreWithRepository } from "../harness/plugin-repositories.ts";
import { INDEX, indexOf } from "../harness/plugin-repositories-server.ts";
import { pluginOf, runCommand } from "../harness/plugins.ts";
import { CSRF, change, refusal } from "../harness/requests.ts";

/** The standard repository, whose place a server of the test takes, and plugins from it (ADR-0047). */
describe("a plugin repository", { timeout: 90_000 }, () => {
  const { repository, core, packageOf, list, refresh, download, stage, confirm, restart, versions } =
    coreWithRepository();

  it("is on the list from the start and is asked only when the user does", async () => {
    const listed = await list();
    expect(listed).toMatchObject({ id: "fdash", standard: true, url: repository.link(INDEX), plugins: [] });
    expect([listed.readAt, listed.problem]).toEqual([undefined, undefined]);
    expect(repository.asked).toEqual([]);
  });

  it("that has no index for us is not available, and everything else works", async () => {
    expect(await refresh("ifOld")).toMatchObject({ problem: "notAvailable", plugins: [] });
    expect((await list()).problem).toBe("notAvailable");
    expect((await core().request("/plugins")).status).toBe(200);
    const unknown = change(core(), "POST", "/plugin-repositories/other/refresh", { when: "now" });
    await refusal(await unknown, 404, "NOT_FOUND");
  });

  it("is read again only when it is old, or at once when the user wants it", async () => {
    const first = await packageOf({ id: "tidy", version: "1.0.0" });
    repository.serve(INDEX, indexOf({ id: "tidy", versions: [repository.publish("1.0.0", first)] }));
    const read = await refresh("ifOld");
    expect(read).toMatchObject({
      name: "Test plugins",
      skipped: [],
      plugins: [{ id: "tidy", offered: "1.0.0" }],
    });
    expect(read.problem).toBeUndefined();
    const asked = repository.asked.length;
    expect(await refresh("ifOld")).toEqual(read);
    expect(repository.asked).toHaveLength(asked);
    // The answer is 304, for the index is the same.
    const again = await refresh("now");
    expect(repository.asked).toHaveLength(asked + 1);
    expect(again.plugins).toEqual(read.plugins);
    expect(again.readAt).toBeGreaterThanOrEqual(read.readAt ?? Number.NaN);
  });

  it("offers versions that fit and says why others do not", async () => {
    const bytes = await packageOf({ id: "tidy", version: "1.0.0" });
    const offered = (version: string, other = {}) => repository.publish(version, bytes, other);
    const tidy = [
      { version: "0.9.0", withdrawn: "It lost files." },
      offered("1.0.0"),
      offered("1.1.0-beta.1", { notes: "https://notes.example/" }),
      offered("2.0.0", { api: "^99.0.0" }),
      offered("2.1.0", { requires: ["no.such.capability"] }),
      offered("broken"),
    ];
    // An id of a plugin that comes with fdash is never offered.
    const { plugins } = (await (await core().request("/plugins")).json()) as { plugins: { id: string }[] };
    const builtin = plugins[0]?.id ?? "";
    expect(builtin).not.toBe("");
    const others = { id: builtin, versions: [offered("99.0.0")] };
    repository.serve(INDEX, indexOf({ id: "tidy", versions: tidy }, others));
    const read = await refresh();
    expect(read.plugins.map(({ id }) => id)).toEqual(["tidy"]);
    expect(versions(read, "tidy")).toEqual(["2.1.0", "2.0.0", "1.1.0-beta.1", "1.0.0", "0.9.0"]);
    const [tidyRead] = read.plugins;
    expect(tidyRead?.offered).toBe("1.0.0");
    expect(tidyRead?.update).toBeUndefined();
    expect(tidyRead?.versions).toMatchObject([
      { misfit: { kind: "capabilities", missing: ["no.such.capability"] } },
      { misfit: { kind: "api", needs: "^99.0.0" } },
      { prerelease: true, notes: "https://notes.example/" },
      { prerelease: false, size: bytes.length },
      { withdrawn: "It lost files." },
    ]);
    expect(read.skipped).toHaveLength(1);
    expect(read.skipped[0]).toContain("tidy broken: ");
    await refusal(await download("tidy", "2.0.0"), 409, "CONFLICT");
    await refusal(await download("tidy", "0.9.0"), 404, "NOT_FOUND");
    await refusal(await download("tidy", "7.0.0"), 404, "NOT_FOUND");
    await refusal(await download(builtin, "99.0.0"), 404, "NOT_FOUND");
  });

  it("gives a plugin that is installed, updated, set back and removed", async () => {
    const add = async (version: string, network: readonly string[] = []) =>
      repository.publish(version, await packageOf({ id: "tidy", version, network }));
    const first = await add("1.0.0");
    repository.serve(INDEX, indexOf({ id: "tidy", versions: [first] }));
    await refresh();
    const staged = await stage("tidy", "1.0.0");
    expect(staged).toMatchObject({ plugin: { id: "tidy", version: "1.0.0", permissions: { network: [] } } });
    expect([staged.upgradeFrom, staged.downgrade, staged.otherSource]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // Nothing is installed before the owner has seen what it asks for.
    expect(await pluginOf(core(), "tidy")).toBeUndefined();
    await confirm(staged);
    await restart();
    expect(await pluginOf(core(), "tidy")).toMatchObject({ version: "1.0.0", repository: "fdash" });
    expect((await runCommand(core(), "message", "tidy.say")).text).toBe("tidy 1.0.0");
    // The start asked nobody and still knows the index.
    expect(versions(await list(), "tidy")).toEqual(["1.0.0"]);

    const second = await add("1.1.0", ["api.example.org"]);
    repository.serve(INDEX, indexOf({ id: "tidy", versions: [first, second] }));
    expect((await refresh()).plugins[0]?.update).toBe("1.1.0");
    const update = await stage("tidy", "1.1.0");
    expect(update).toMatchObject({
      upgradeFrom: "1.0.0",
      plugin: { permissions: { network: ["api.example.org"] } },
    });
    await confirm(update);
    await restart();
    expect((await runCommand(core(), "message", "tidy.say")).text).toBe("tidy 1.1.0");
    expect((await list()).plugins[0]?.update).toBeUndefined();

    const back = await stage("tidy", "1.0.0");
    expect(back).toMatchObject({ upgradeFrom: "1.1.0", downgrade: true });
    await refusal(await download("tidy", "1.1.0"), 409, "CONFLICT");
    expect((await change(core(), "DELETE", "/plugins/tidy?deleteData=true")).status).toBe(200);
    await restart();
    expect(await pluginOf(core(), "tidy")).toBeUndefined();
  });

  it("gives a plugin the data of one from elsewhere only when the user says so", async () => {
    const settings = join(core().config, "plugin-data", "own", "settings.json");
    const own = await packageOf({ id: "own", version: "1.0.0" });
    const upload = async () => {
      const response = await core().request("/plugins?name=own.fdplug", {
        method: "POST",
        headers: { ...CSRF, "content-type": "application/octet-stream" },
        body: own,
      });
      expect(response.status).toBe(200);
      return StagedPluginSchema.parse(await response.json());
    };
    const exists = () =>
      access(settings).then(
        () => true,
        () => false,
      );
    repository.serve(INDEX, indexOf({ id: "own", versions: [repository.publish("1.0.0", own)] }));
    await refresh();
    const uploaded = await upload();
    expect(uploaded.otherSource).toBeUndefined();
    await confirm(uploaded);
    await restart();
    expect((await pluginOf(core(), "own"))?.repository).toBeUndefined();
    await mkdir(join(settings, ".."), { recursive: true });
    await writeFile(settings, "{}");

    // The same version, but another package.
    const other = await stage("own", "1.0.0");
    expect(other.otherSource).toBe(true);
    await confirm(other, "?keepData=true");
    await restart();
    expect((await pluginOf(core(), "own"))?.repository).toBe("fdash");
    expect(await exists()).toBe(true);

    await refusal(await download("own", "1.0.0"), 409, "CONFLICT");
    const next = await packageOf({ id: "own", version: "1.1.0" });
    const response = await core().request("/plugins?name=own.fdplug", {
      method: "POST",
      headers: { ...CSRF, "content-type": "application/octet-stream" },
      body: next,
    });
    const back = StagedPluginSchema.parse(await response.json());
    expect(back.otherSource).toBe(true);
    await confirm(back);
    await restart();
    expect((await pluginOf(core(), "own"))?.repository).toBeUndefined();
    expect(await exists()).toBe(false);
  });
});

/** The rule that everything is `https:` has one exception, which nobody uses by mistake. */
describe("the address of a test repository", () => {
  it("is refused when it is not on this machine", async () => {
    const env = { FDASH_TEST_PLUGIN_REPOSITORY: "http://plugins.example:80/index.json" };
    await expect(startTestedCore({ env })).rejects.toThrow();
  });
});
