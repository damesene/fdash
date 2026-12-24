import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { processCommandLines } from "../process/process-command-lines.ts";
import { killLeftoverPluginHosts, PluginHostOwner } from "./leftover-plugin-hosts.ts";

const BASE = fileURLToPath(new URL("../../../../.test-tmp/", import.meta.url));
/** A server: starts a host in a group of its own, given the owner's argument without the server's id. */
const SERVER = `
  const [entry, owner] = process.argv.slice(1);
  const host = require("node:child_process").spawn(process.execPath, [entry, owner + process.pid], {
    detached: true,
    stdio: "ignore",
  });
  console.log(host.pid);
  setInterval(() => undefined, 60_000);
`;

// Elsewhere hosts end with their server, or processes cannot be told apart.
describe.runIf(process.platform === "linux")("plugin hosts a killed server leaves behind", () => {
  let dir: string;
  let entry: string;
  const servers: ChildProcess[] = [];

  beforeEach(async () => {
    await mkdir(BASE, { recursive: true });
    dir = await mkdtemp(join(BASE, "leftover-hosts-"));
    entry = join(dir, "host.js");
    await writeFile(entry, "for (;;);");
  });

  afterEach(async () => {
    for (const { pid, args } of await processCommandLines())
      if (args.includes(entry)) process.kill(pid, "SIGKILL");
    for (const server of servers.splice(0)) server.kill("SIGKILL");
    await rm(dir, { recursive: true, force: true });
  });

  const ownerOf = async (folder: string) => {
    await mkdir(join(dir, folder), { recursive: true });
    const owner = await PluginHostOwner.ofFolder(join(dir, folder));
    if (owner === undefined) throw new Error("no owner");
    return owner;
  };
  /** A server on the folder, and the process id of its host. */
  const serve = async (owner: PluginHostOwner) => {
    const argument = owner.argument(0).replace(/0$/, "");
    const server = spawn(process.execPath, ["-e", SERVER, entry, argument], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    servers.push(server);
    const [said] = (await once(server.stdout, "data")) as [Buffer];
    return { server, host: Number(String(said)) };
  };
  const running = async () =>
    (await processCommandLines()).filter(({ args }) => args[1] === entry).map(({ pid }) => pid);

  it("are killed, and only those of the same data folder", async () => {
    const [ours, others] = [await ownerOf("ours"), await ownerOf("others")];
    const left = await serve(ours);
    const alive = await serve(ours);
    const foreign = await serve(others);
    for (const { server } of [left, foreign]) {
      server.kill("SIGKILL");
      await once(server, "exit");
    }
    expect(await killLeftoverPluginHosts(ours, join(dir, "another-host.js"))).toEqual([]);
    expect(await killLeftoverPluginHosts(ours, entry)).toEqual([left.host]);
    // The host of a server that runs is its own business, also on the same folder.
    await expect.poll(async () => (await running()).sort()).toEqual([alive.host, foreign.host].sort());
  });
});

describe("the owner of a plugin host", () => {
  it("is not told where hosts end with their server", async () => {
    expect(await PluginHostOwner.ofFolder(BASE, "win32")).toBeUndefined();
  });

  it("is told by the numbers of the folder and the server's process id", async () => {
    await mkdir(BASE, { recursive: true });
    const owner = await PluginHostOwner.ofFolder(BASE, "linux");
    const argument = owner?.argument(7) ?? "";
    expect(argument).toMatch(/^--fdash-host-of=\d+:\d+:7$/);
    expect(owner?.serverOf(["node", "/app/host.js", argument], "/app/host.js")).toBe(7);
    for (const other of [
      ["node", "/other/host.js", argument],
      ["node", "/app/host.js", argument.replace("=", "=1")],
      ["node", "/app/host.js", argument.replace(":7", "")],
      ["node", "/app/host.js"],
    ]) {
      expect(owner?.serverOf(other, "/app/host.js"), other.join(" ")).toBeUndefined();
    }
  });
});
