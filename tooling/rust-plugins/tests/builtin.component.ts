import { readdirSync, readFileSync } from "node:fs";
import {
  PLUGIN_CAPABILITIES,
  PLUGIN_SDK_VERSIONS,
  type PluginModule,
  parsePluginManifest,
} from "@fdash-app/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { componentPlugin } from "./component-plugin.ts";
import { endProcesses } from "./server-process.ts";

/**
 * Every built-in plugin in Rust as it is built, against a host that serves nothing: in every run context it
 * answers the handshake as its manifest declares, needs only capabilities fdash knows, and activates and
 * deactivates without an import (brief 14.1 item 9). The same of the JavaScript ones: apps/plugin-host
 * `builtin-plugins.test.ts`.
 */
const PLUGINS = new URL("../../../plugins/", import.meta.url);

const manifests = readdirSync(PLUGINS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
  .map(({ name }) => {
    const text = readFileSync(new URL(`${name}/manifest.json`, PLUGINS), "utf8");
    const manifest = parsePluginManifest(JSON.parse(text));
    if (!manifest.success) throw new Error(`plugins/${name}/manifest.json: ${manifest.error.message}`);
    return manifest.data;
  });
const inRust = manifests.filter(({ entry }) => entry.runtime === "wasm");

afterAll(endProcesses);

it("covers the plugins in Rust", () => {
  expect(inRust.map(({ id }) => id)).toEqual(["checksum"]);
});

describe.each(inRust)("$id", ({ id, activation, capabilities }) => {
  it.each(["host", "task", "sandbox"] as const)(
    "answers the handshake as its manifest declares (%s)",
    async (context) => {
      const imports: string[] = [];
      const host = new Proxy(
        {},
        {
          get: (_, name) => {
            imports.push(String(name));
            return undefined;
          },
        },
      );
      const plugin = componentPlugin(id, undefined, context);
      const [imported, runtime] = [host, {}] as unknown as Parameters<PluginModule["create"]>;
      const exports = plugin.create(imported, runtime);
      const reply = await exports.lifecycle.hello({} as never);
      expect(PLUGIN_SDK_VERSIONS).toContain(reply.sdkVersion);
      expect([...reply.requires].sort()).toEqual([...capabilities.requires].sort());
      expect([...reply.uses].sort()).toEqual([...capabilities.uses].sort());
      expect(PLUGIN_CAPABILITIES).toEqual(expect.arrayContaining([...reply.requires, ...reply.uses]));
      if (context === "host") {
        for (const event of activation) await exports.lifecycle.activate({ event });
        await exports.lifecycle.deactivate();
      }
      expect(imports).toEqual([]);
    },
  );
});
