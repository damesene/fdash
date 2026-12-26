import type { CoreClient } from "../ports/core-client.ts";
import type { Schedule } from "./outbox.ts";
import type { ScreenHost } from "./screen-host.ts";

/** What a `ScreenClient` stands on. */
export interface ScreenClientDeps {
  readonly client: Pick<
    CoreClient,
    "openPluginScreen" | "sendScreenMessages" | "closePluginScreen" | "subscribe"
  >;
  readonly pluginId: string;
  readonly screenId: string;
  readonly host: ScreenHost;
  readonly schedule: Schedule;
  readonly newId: () => string;
}
