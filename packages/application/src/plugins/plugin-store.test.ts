import { OWNER_USER_ID, type UserId, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { InMemoryPluginKvStore, InMemoryPluginSettingsRepository } from "../testing/plugin-fakes.ts";
import { PLUGIN_KV_LIMITS, PluginStore } from "./plugin-store.ts";

function setup() {
  const settings = new InMemoryPluginSettingsRepository();
  const store = new PluginStore({ kv: new InMemoryPluginKvStore(), settings });
  const owner = { pluginId: "checksum", userId: OWNER_USER_ID };
  return { store, settings, owner };
}

describe("PluginStore", () => {
  it("keeps user data per user and plugin, global data per plugin", async () => {
    const { store, owner } = setup();
    const other = { pluginId: "checksum", userId: "other" as UserId };
    unwrap(await store.handle(owner, { method: "kv.set", scope: "user", key: "k", value: { n: 1 } }));
    unwrap(await store.handle(owner, { method: "kv.set", scope: "global", key: "k", value: "shared" }));
    expect(unwrap(await store.handle(owner, { method: "kv.get", scope: "user", key: "k" }))).toEqual({
      n: 1,
    });
    expect(unwrap(await store.handle(other, { method: "kv.get", scope: "user", key: "k" }))).toBeUndefined();
    expect(unwrap(await store.handle(other, { method: "kv.get", scope: "global", key: "k" }))).toBe("shared");
    const otherPlugin = { ...owner, pluginId: "other" };
    expect(
      unwrap(await store.handle(otherPlugin, { method: "kv.get", scope: "global", key: "k" })),
    ).toBeUndefined();
  });

  it("lists keys by prefix and deletes", async () => {
    const { store, owner } = setup();
    for (const key of ["b", "a1", "a2"]) {
      unwrap(await store.handle(owner, { method: "kv.set", scope: "user", key, value: key }));
    }
    expect(unwrap(await store.handle(owner, { method: "kv.list", scope: "user", prefix: "a" }))).toEqual([
      "a1",
      "a2",
    ]);
    unwrap(await store.handle(owner, { method: "kv.delete", scope: "user", key: "a1" }));
    unwrap(await store.handle(owner, { method: "kv.delete", scope: "user", key: "missing" }));
    expect(unwrap(await store.handle(owner, { method: "kv.list", scope: "user" }))).toEqual(["a2", "b"]);
  });

  it("refuses empty and long keys and values over the limit", async () => {
    const { store, owner } = setup();
    const tooLongKey = "k".repeat(PLUGIN_KV_LIMITS.maxKeyLength + 1);
    for (const key of ["", tooLongKey]) {
      const refused = await store.handle(owner, { method: "kv.set", scope: "user", key, value: 1 });
      expect(refused.ok ? undefined : refused.error.code).toBe("VALIDATION_ERROR");
    }
    const big = "é".repeat(PLUGIN_KV_LIMITS.maxValueBytes / 2);
    const refused = await store.handle(owner, { method: "kv.set", scope: "user", key: "big", value: big });
    expect(refused.ok ? undefined : refused.error.code).toBe("VALIDATION_ERROR");
  });

  it("gives plugin code its settings", async () => {
    const { store, settings, owner } = setup();
    expect(unwrap(await store.handle(owner, { method: "settings.get" }))).toEqual({});
    unwrap(await settings.update("checksum", { set: { algorithm: "sha256" }, remove: [] }, 0));
    expect(unwrap(await store.handle(owner, { method: "settings.get" }))).toEqual({ algorithm: "sha256" });
  });
});
