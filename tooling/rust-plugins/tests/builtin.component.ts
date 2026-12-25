import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename } from "node:path";
import {
  PLUGIN_API_VERSIONS,
  PLUGIN_CAPABILITIES,
  type PluginModule,
  parsePluginManifest,
} from "@fdash-app/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { ALL, componentFile, repo } from "../plugins.mjs";
import { componentPlugin } from "./component-plugin.ts";
import { endProcesses } from "./server-process.ts";

/**
 * Every built-in plugin in Rust as it is built, against a host that serves nothing: in every run context it
 * answers the handshake as its manifest declares, needs only capabilities fdash knows, and activates and
 * deactivates without an import (brief 14.1 item 9). The handshake says nothing of the deployment but the build,
 * so a plugin must answer the server and the desktop app alike (OQ-13).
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
const DEPLOYMENTS = ["server", "desktop"];
const CONTEXTS = ["host", "task", "sandbox"] as const;
const inRust = manifests.filter(({ entry }) => entry.runtime === "wasm");

afterAll(endProcesses);

it("covers every built-in plugin with server code", () => {
  expect(inRust.map(({ id }) => id)).toEqual(["archive-zip", "checksum", "renditions"]);
  const withServerCode = manifests.filter(({ entry }) => entry.server !== undefined);
  expect(withServerCode).toEqual(inRust);
  for (const { entry } of inRust) expect(entry.server).toBe("dist/server.wasm");
});

describe.each(inRust)("$id", ({ id, activation, capabilities }) => {
  it.each(DEPLOYMENTS.flatMap((deployment) => CONTEXTS.map((context) => [deployment, context] as const)))(
    "answers the handshake as its manifest declares (%s, %s)",
    async (deployment, context) => {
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
      const plugin = componentPlugin(id, undefined, context, `${deployment}-test`);
      const [imported, runtime] = [host, {}] as unknown as Parameters<PluginModule["create"]>;
      const exports = plugin.create(imported, runtime);
      const reply = await exports.lifecycle.hello({} as never);
      expect(PLUGIN_API_VERSIONS).toContain(reply.apiVersion);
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

/** `true` where the text is, whichever way its path is written. */
const holds = (bytes: Buffer, text: string) => bytes.toString("latin1").toLowerCase().includes(text);

it.each(Object.keys(ALL))("%s names no folder of the machine it was built on", (id) => {
  const component = readFileSync(componentFile(id));
  const user = basename(homedir()).toLowerCase();
  for (const place of [`/${user}/`, `\\${user}\\`, ...[repo, homedir()].map((path) => path.toLowerCase())])
    expect(holds(component, place), place).toBe(false);
});
