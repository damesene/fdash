import { type DomainError, domainError, err, ok, type Result, type UserId } from "@fdash-app/domain";
import type { PluginKvScope, PluginKvStore } from "../ports/plugin-kv-store.ts";
import type { PluginSettingsRepository } from "../ports/plugin-settings-repository.ts";

/**
 * A request of plugin code for its stored data: the host imports `kv` and `settings` of the plugin
 * runtime interface (ADR-0023), as the adapter that received them validated them.
 */
export type PluginStoreRequest =
  | { readonly method: "kv.get"; readonly scope: "global" | "user"; readonly key: string }
  | {
      readonly method: "kv.set";
      readonly scope: "global" | "user";
      readonly key: string;
      readonly value: unknown;
    }
  | { readonly method: "kv.delete"; readonly scope: "global" | "user"; readonly key: string }
  | { readonly method: "kv.list"; readonly scope: "global" | "user"; readonly prefix?: string }
  | { readonly method: "settings.get" };

/** Who a request acts for: the plugin and the caller of the plugin call (ADR-0020). */
export interface PluginStoreCaller {
  readonly pluginId: string;
  readonly userId: UserId;
}

/** Served to plugin hosts and plugin task workers by the composition root. */
export interface PluginStoreAccess {
  handle(caller: PluginStoreCaller, request: PluginStoreRequest): Promise<Result<unknown, DomainError>>;
}

/**
 * Limits that keep one plugin from filling the database (decisions log "M5: plugin KV limits").
 * `maxKeyLength` counts UTF-16 code units (JavaScript string length), so a key of characters
 * outside the BMP holds fewer characters.
 */
export const PLUGIN_KV_LIMITS = { maxKeyLength: 256, maxValueBytes: 64 * 1024 } as const;

/**
 * Plugin key-value data and settings for plugin code (brief 8.5 `t.kv`, `t.settings`): `user` scope
 * is the caller's, `global` the instance's. The plugin id comes from the process the request
 * arrived on, never from the plugin, so a plugin reaches only its own data.
 */
export class PluginStore implements PluginStoreAccess {
  readonly #kv: PluginKvStore;
  readonly #settings: PluginSettingsRepository;

  constructor(deps: { readonly kv: PluginKvStore; readonly settings: PluginSettingsRepository }) {
    this.#kv = deps.kv;
    this.#settings = deps.settings;
  }

  async handle(
    caller: PluginStoreCaller,
    request: PluginStoreRequest,
  ): Promise<Result<unknown, DomainError>> {
    if (request.method === "settings.get") {
      const settings = await this.#settings.get(caller.pluginId);
      return settings.ok ? ok(settings.value.value) : settings;
    }
    const scope: PluginKvScope =
      request.scope === "global" ? { kind: "global" } : { kind: "user", ownerId: caller.userId };
    switch (request.method) {
      case "kv.get": {
        const key = checkKey(request.key);
        return key.ok ? this.#kv.get(caller.pluginId, scope, request.key) : key;
      }
      case "kv.set": {
        const key = checkKey(request.key);
        if (!key.ok) return key;
        const size = utf8Length(JSON.stringify(request.value) ?? "null");
        if (size > PLUGIN_KV_LIMITS.maxValueBytes) {
          return err(
            domainError(
              "VALIDATION_ERROR",
              `A value may have at most ${PLUGIN_KV_LIMITS.maxValueBytes} bytes`,
              {
                size,
              },
            ),
          );
        }
        return this.#kv.set(caller.pluginId, scope, request.key, request.value);
      }
      case "kv.delete": {
        const key = checkKey(request.key);
        return key.ok ? this.#kv.delete(caller.pluginId, scope, request.key) : key;
      }
      case "kv.list":
        return this.#kv.list(caller.pluginId, scope, request.prefix);
    }
  }
}

function checkKey(key: string): Result<void, DomainError> {
  return key.length > 0 && key.length <= PLUGIN_KV_LIMITS.maxKeyLength
    ? ok()
    : err(
        domainError("VALIDATION_ERROR", `A key has 1 to ${PLUGIN_KV_LIMITS.maxKeyLength} UTF-16 code units`, {
          length: key.length,
        }),
      );
}

/** Bytes of a string in UTF-8 (without the DOM's `TextEncoder`). */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}
