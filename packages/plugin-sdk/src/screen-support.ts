import type { PluginModule, pluginRuntime, ScreenMessage, ScreenOpening } from "@fdash-app/contracts";
import type { CallContext } from "./call-context.ts";
import { errorCodeOf, pluginError } from "./plugin-error.ts";
import type { ScreenDefinition } from "./screen/screen.ts";
import { ScreenSession } from "./screen/screen-session.ts";

type Host = Parameters<PluginModule["create"]>[0];

/** What every place that runs JavaScript has; the SDK takes no types of Node or of a browser. */
declare const setTimeout: (run: () => void, ms: number) => unknown;
declare const clearTimeout: (timer: unknown) => void;

/** The guest `screens` export: one call is one opened screen, and ends with it. */
export function screensExport(
  host: Host,
  definitions: Readonly<Record<string, ScreenDefinition>>,
  context: (call: pluginRuntime.CallInfo) => CallContext,
): pluginRuntime.GuestScreens {
  return {
    async run(call, { screenId, opening }) {
      const definition = Object.hasOwn(definitions, screenId) ? definitions[screenId] : undefined;
      if (definition === undefined) throw pluginError("unsupported", `Unknown screen '${screenId}'`);
      const { kv, log, settings } = context(call);
      // fdash checked the opening and the messages against the contract.
      const session = new ScreenSession(definition, opening as unknown as ScreenOpening, {
        kv: {
          get: async (key) => (await kv.get("user", key)) ?? undefined,
          set: (key, value) => kv.set("user", key, value),
          delete: (key) => kv.delete("user", key),
          list: (prefix) => kv.list("user", prefix),
        },
        settings,
        log,
        now: () => Date.now(),
        timer: (ms, run) => {
          const timer = setTimeout(run, ms);
          return () => clearTimeout(timer);
        },
        update: (update) => host.screen.update(call.id, update as unknown as pluginRuntime.JsonValue),
      });
      try {
        await Promise.race([session.failed, relay(host, call.id, session)]);
      } finally {
        session.close();
      }
    },
  };
}

/** Hands the messages of the user interface to the screen until it is closed. */
async function relay(host: Host, call: number, session: ScreenSession): Promise<void> {
  for (;;) {
    let messages: readonly unknown[];
    try {
      messages = await host.screen.next(call);
    } catch (error) {
      if (errorCodeOf(error) === "cancelled") return;
      throw error;
    }
    session.receive(messages as readonly ScreenMessage[]);
  }
}
