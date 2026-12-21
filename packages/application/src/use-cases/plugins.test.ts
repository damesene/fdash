import { OWNER_IDENTITY, unwrap } from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { PluginManager } from "../plugins/plugin-manager.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { DisablePlugin, EnablePlugin, ListPlugins } from "./plugins.ts";

async function setup() {
  const plugins = new PluginManager({
    discovery: new InMemoryPluginDiscovery([discovered(testPluginManifest("checksum"))]),
    state: new InMemoryPluginStateRepository(),
    events: new RecordingEventPublisher(),
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
  });
  unwrap(await plugins.load());
  const stopped: string[] = [];
  const deps = {
    plugins,
    pluginHosts: { stop: async (id: string) => void stopped.push(id) },
    access: new FixedAccessPolicy("allow"),
  };
  return { deps, stopped };
}

describe("plugin use cases", () => {
  it("lists the plugins with no restart required while nothing is pending", async () => {
    const { deps } = await setup();
    const listed = unwrap(await new ListPlugins(deps).execute(OWNER_IDENTITY));
    expect(listed.restartRequired).toBe(false);
    expect(listed.plugins.map((plugin) => plugin.id)).toEqual(["checksum"]);
  });

  it("disabling stops the plugin's host; enabling does not start it", async () => {
    const { deps, stopped } = await setup();
    expect(unwrap(await new DisablePlugin(deps).execute(OWNER_IDENTITY, "checksum")).status).toBe("disabled");
    expect(stopped).toEqual(["checksum"]);
    expect(unwrap(await new EnablePlugin(deps).execute(OWNER_IDENTITY, "checksum")).status).toBe("enabled");
    expect(stopped).toEqual(["checksum"]);
  });

  it("asks for `manage` on the plugin before changing it, and stops nothing for an unknown one", async () => {
    const { deps, stopped } = await setup();
    const access = new FixedAccessPolicy("allow");
    const missing = await new DisablePlugin({ ...deps, access }).execute(OWNER_IDENTITY, "nope");
    expect(missing.ok ? undefined : missing.error.code).toBe("NOT_FOUND");
    expect(stopped).toEqual([]);
    expect(access.checks).toEqual([{ action: "manage", resource: { kind: "plugin", pluginId: "nope" } }]);
  });
});
