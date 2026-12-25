import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  PLUGIN_CAPABILITIES,
  PLUGIN_SDK_VERSIONS,
  parsePluginManifest,
  pluginRuntime,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { PluginProcess } from "./plugin-process.ts";
import { RuntimeFailure, RuntimePeer, runtimeError } from "./runtime-peer.ts";

/**
 * Every built-in plugin with server code against a fake host (brief 14.1 item 9, m5-plan item
 * 20): its server module, loaded from source as the plugin process loads its built entry, runs in
 * the real `PluginProcess`; the test plays the core over the runtime protocol (ADR-0023). In every
 * run context the plugin answers the handshake with what its manifest declares, needs only
 * capabilities fdash knows, and activates and deactivates without touching a host import.
 *
 * Deployments: the runtime interface carries no `host` (WIT `host-hello` has no platform field
 * yet; `host: "desktop"` exists only as a when clause key, see `builtin-manifests.test.ts`), so the
 * server and the desktop configuration differ here only in the build announced; a plugin must
 * answer both alike, which proves it reads nothing about its deployment from the handshake.
 *
 * A plugin in Rust runs here in its JavaScript form, which stays until both are measured (ADR-0042); its
 * component is tested in tooling/rust-plugins/tests/builtin.component.ts.
 */
const plugins = fileURLToPath(new URL("../../../plugins/", import.meta.url));

interface BuiltinPlugin {
  readonly id: string;
  readonly manifest: ReturnType<typeof parsePluginManifest> & { success: true };
}

function builtinPlugins(): BuiltinPlugin[] {
  return readdirSync(plugins, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => ({
      id: entry.name,
      manifest: parsePluginManifest(
        JSON.parse(readFileSync(join(plugins, entry.name, "manifest.json"), "utf8")),
      ) as BuiltinPlugin["manifest"],
    }));
}

const timers = {
  setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** The plugin process of one built-in plugin, with the test as the core at the other end. */
function runPlugin(id: string) {
  const hostImports: string[] = [];
  let toPlugin: (message: unknown) => void = () => undefined;
  const core: RuntimePeer = new RuntimePeer({
    link: {
      send: (message) => {
        queueMicrotask(() => toPlugin(JSON.parse(JSON.stringify(message))));
        return true;
      },
    },
    serves: pluginRuntime.HOST_METHODS,
    calls: pluginRuntime.GUEST_METHODS,
    timers,
    handle: (method) => {
      hostImports.push(method);
      throw new RuntimeFailure(runtimeError("unsupported", `${method} is not served by the fake host`));
    },
    unexpected: (error) => runtimeError("ioError", String(error)),
    onProtocolError: (reason) => {
      throw new Error(`protocol error: ${reason}`);
    },
  });
  new PluginProcess({
    link: {
      send: (message) => {
        queueMicrotask(() => core.receive(JSON.parse(JSON.stringify(message))));
        return true;
      },
      onMessage: (listener) => {
        toPlugin = listener;
      },
      openStream: () => {
        throw new Error("no streams in a handshake");
      },
      onStream: () => undefined,
    },
    pluginId: id,
    load: async () =>
      ((await import(pathToFileURL(join(plugins, id, "src", "server.ts")).href)) as { default?: unknown })
        .default,
    exit: () => {
      throw new Error("the plugin process would exit");
    },
    timers,
  });
  return { core, hostImports };
}

const withServerCode = builtinPlugins().filter((plugin) => plugin.manifest.data.entry.server !== undefined);
/** What the JavaScript form of a plugin in Rust uses besides (tooling/rust-plugins/build-javascript.mjs). */
const JAVASCRIPT_USES: Readonly<Record<string, readonly string[]>> = { renditions: ["log", "wasm.threads"] };
const DEPLOYMENTS = ["server", "desktop"] as const;
const CONTEXTS = ["host", "task", "sandbox"] as const;

describe("built-in plugins against a fake host (brief 14.1 item 9)", () => {
  it("covers every built-in plugin with server code, built from src/server.ts", () => {
    expect(withServerCode.map((plugin) => plugin.id).sort()).toEqual([
      "archive-zip",
      "checksum",
      "renditions",
    ]);
    for (const plugin of builtinPlugins()) expect(plugin.manifest.success, plugin.id).toBe(true);
    for (const plugin of withServerCode) {
      const { runtime, server } = plugin.manifest.data.entry;
      expect(server).toBe(runtime === "wasm" ? "dist/server.wasm" : "dist/server.js");
    }
  });

  describe.each(withServerCode)("$id", ({ id, manifest }) => {
    it.each(DEPLOYMENTS.flatMap((deployment) => CONTEXTS.map((context) => ({ deployment, context }))))(
      "answers the handshake as its manifest declares ($deployment, $context)",
      async ({ deployment, context }) => {
        const { core, hostImports } = runPlugin(id);
        const hello = await core.request("lifecycle.hello", {
          hello: {
            hostVersion: `${deployment}-test`,
            sdkVersions: [...PLUGIN_SDK_VERSIONS],
            capabilities: [...PLUGIN_CAPABILITIES],
            context,
            pluginId: id,
          },
        });
        expect(hello.ok, JSON.stringify(hello)).toBe(true);
        const reply = (hello.ok ? hello.value : {}) as pluginRuntime.HelloReply;
        expect(PLUGIN_SDK_VERSIONS).toContain(reply.sdkVersion);
        expect([...reply.requires].sort()).toEqual([...manifest.data.capabilities.requires].sort());
        expect([...reply.uses].sort()).toEqual(
          [...(JAVASCRIPT_USES[id] ?? manifest.data.capabilities.uses)].sort(),
        );
        for (const capability of [...reply.requires, ...reply.uses]) {
          expect(PLUGIN_CAPABILITIES as readonly string[]).toContain(capability);
        }
        if (context === "host") {
          for (const event of manifest.data.activation) {
            const activated = await core.request("lifecycle.activate", { activation: { event } });
            expect(activated.ok, `${event}: ${JSON.stringify(activated)}`).toBe(true);
          }
          expect((await core.request("lifecycle.deactivate", {})).ok).toBe(true);
        }
        expect(hostImports).toEqual([]);
      },
    );
  });
});
