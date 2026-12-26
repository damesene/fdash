import { join } from "node:path";
import {
  ListPluginRepositoriesResponseSchema,
  type PluginRepositoryDto,
  PluginRepositorySchema,
  type StagedPluginDto,
  StagedPluginSchema,
} from "@fdash-app/contracts";
import { afterAll, beforeAll, expect } from "vitest";
import { startTestedCore, type TestedCore } from "./core.ts";
import { INDEX, PluginRepository } from "./plugin-repositories-server.ts";
import { change } from "./requests.ts";
import { type SmallPlugin, smallPackage } from "./small-plugin.ts";

/** A core whose standard repository is one of the test, for the cases of a `describe`, and the calls they make. */
export function coreWithRepository() {
  const repository = new PluginRepository();
  let running: TestedCore | undefined;
  const core = () => {
    if (running === undefined) throw new Error("The core runs only while the cases do");
    return running;
  };
  beforeAll(async () => {
    await repository.start();
    running = await startTestedCore({ env: { FDASH_TEST_PLUGIN_REPOSITORY: repository.link(INDEX) } });
  });
  afterAll(async () => {
    await running?.stop();
    await repository.stop();
  });

  const packageOf = (plugin: SmallPlugin) => smallPackage(join(core().config, "..", "packages"), plugin);
  const list = async (): Promise<PluginRepositoryDto> => {
    const response = await core().request("/plugin-repositories");
    expect(response.status).toBe(200);
    const { repositories } = ListPluginRepositoriesResponseSchema.parse(await response.json());
    const [only, ...others] = repositories;
    expect(others).toEqual([]);
    if (only === undefined) throw new Error("There is no repository");
    return only;
  };
  const refresh = async (when: "ifOld" | "now" = "now"): Promise<PluginRepositoryDto> => {
    const response = await change(core(), "POST", "/plugin-repositories/fdash/refresh", { when });
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return PluginRepositorySchema.parse(JSON.parse(text));
  };
  const download = (pluginId: string, version: string) =>
    change(core(), "POST", "/plugin-repositories/fdash/packages", { pluginId, version });
  const stage = async (pluginId: string, version: string): Promise<StagedPluginDto> => {
    const response = await download(pluginId, version);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return StagedPluginSchema.parse(JSON.parse(text));
  };
  const confirm = async ({ token }: StagedPluginDto, query = "") => {
    const response = await change(core(), "POST", `/plugins/staged/${token}/confirm${query}`);
    expect(response.status).toBe(200);
  };
  const restart = async () => {
    expect((await change(core(), "POST", "/system/restart", { mode: "now" })).status).toBe(200);
    expect(await core().ended()).toBe(75);
    await core().startAgain();
  };
  const versions = ({ plugins }: PluginRepositoryDto, id: string) =>
    plugins.find((plugin) => plugin.id === id)?.versions.map(({ version }) => version);
  return { repository, core, packageOf, list, refresh, download, stage, confirm, restart, versions };
}
