import { stat } from "node:fs/promises";
import { killProcessGroup } from "../process/orphan-cleanup.ts";
import { type ProcessCommandLine, processCommandLines } from "../process/process-command-lines.ts";
import { isChildOf } from "../process/process-parent.ts";

const OWNER_ARG = "--fdash-host-of=";

/**
 * Whose a plugin host is, as its command line says: `<device>:<file number>:<process id>`, the data folder
 * of an fdash and its server. The folder by its numbers, because they tell a copy of it, or a folder of the
 * same name in a container, from the folder itself.
 */
export class PluginHostOwner {
  readonly #folder: string;

  private constructor(folder: string) {
    this.#folder = folder;
  }

  /**
   * `undefined` on a system whose processes fdash cannot tell apart that well (on Windows, where children end
   * with their server, it is not needed), and when the folder cannot be read.
   */
  static async ofFolder(
    dataDir: string,
    platform: NodeJS.Platform = process.platform,
  ): Promise<PluginHostOwner | undefined> {
    if (platform !== "linux") return undefined;
    try {
      const { dev, ino } = await stat(dataDir, { bigint: true });
      return new PluginHostOwner(`${dev}:${ino}`);
    } catch {
      return undefined;
    }
  }

  /** The argument for the hosts of this process. */
  argument(serverPid: number = process.pid): string {
    return `${OWNER_ARG}${this.#folder}:${serverPid}`;
  }

  /** The process id of the server that started this host of our folder; `undefined` for any other process. */
  serverOf(args: readonly string[], hostEntry: string): number | undefined {
    const owner = args.find((arg) => arg.startsWith(OWNER_ARG))?.slice(OWNER_ARG.length);
    const [, folder, server] = /^(.*):(\d+)$/.exec(owner ?? "") ?? [];
    return folder === this.#folder && args.includes(hostEntry) ? Number(server) : undefined;
  }
}

/**
 * Kills the plugin hosts whose server ended without them, and answers their process ids. A host ends when its
 * link does, but one in an endless loop never hears of it.
 *
 * Two things have to hold, so no host of another fdash is ever hit: the host was started for this data folder,
 * and its parent is no longer the server that started it. A host whose parent cannot be read is left alone.
 */
export async function killLeftoverPluginHosts(owner: PluginHostOwner, hostEntry: string): Promise<number[]> {
  const isLeft = async ({ pid, args }: ProcessCommandLine) => {
    const server = owner.serverOf(args, hostEntry);
    return server !== undefined && (await isChildOf(pid, server)) === false;
  };
  const killed: number[] = [];
  for (const host of await processCommandLines()) {
    if (!(await isLeft(host))) continue;
    killProcessGroup(host.pid);
    killed.push(host.pid);
  }
  return killed;
}
