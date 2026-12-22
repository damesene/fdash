import {
  domainError,
  err,
  OWNER_IDENTITY,
  ok,
  type RootId,
  type UserId,
  type UserIdentity,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import { PluginManager } from "../plugins/plugin-manager.ts";
import type { PluginGuestCall } from "../ports/plugin-host-pool.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { ComputePluginColumn, MAX_COLUMN_BATCH } from "./plugin-columns.ts";

const COLUMN = "movies.year";

async function setup(answer: (call: PluginGuestCall, identity: UserIdentity) => unknown = () => undefined) {
  const clock = new FakeClock();
  const vfs = new InMemoryVfs({ rootId: "media" as RootId, clock })
    .seedFile("/a.txt", "a")
    .seedFile("/b.txt", "bb")
    .seedDir("/d");
  const roots = new InMemoryRootRegistry([vfs]);
  const manifest = testPluginManifest("movies", { version: "1.0.0" });
  const plugins = new PluginManager({
    discovery: new InMemoryPluginDiscovery([
      discovered({
        ...manifest,
        contributes: {
          ...manifest.contributes,
          columns: [
            { id: COLUMN, title: "Year", type: "number" },
            { id: "movies.genre", title: "Genre", type: "text" },
          ],
        },
      }),
    ]),
    state: new InMemoryPluginStateRepository(),
    events: new RecordingEventPublisher(),
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
  });
  unwrap(await plugins.load());
  const calls: PluginGuestCall[] = [];
  const useCase = new ComputePluginColumn({
    plugins,
    access: new FixedAccessPolicy("allow"),
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1_000 }),
    pluginHosts: {
      call: async (_pluginId, call, identity) => {
        calls.push(call);
        const value = answer(call, identity);
        return (value === "fails" ? err(domainError("PLUGIN_ERROR", "boom")) : ok(value)) as never;
      },
    },
  });
  return { useCase, calls, plugins, clock, vfs };
}

describe("ComputePluginColumn (brief 8.6)", () => {
  it("asks the plugin once per changed entry, with kind, size and time, and keeps the values", async () => {
    const { useCase, calls } = await setup((call) =>
      call.method === "columns.compute"
        ? call.entries.map((entry) => (entry.kind === "file" ? 2001 : "n/a"))
        : [],
    );
    const paths = [p("/media/a.txt"), p("/media/d")];
    expect(unwrap(await useCase.execute(OWNER_IDENTITY, "movies", COLUMN, paths))).toEqual([2001, null]);
    expect(calls).toMatchObject([
      {
        method: "columns.compute",
        columnId: COLUMN,
        entries: [
          { path: p("/media/a.txt"), kind: "file", size: 1 },
          { path: p("/media/d"), kind: "directory" },
        ],
      },
    ]);
    // Cached: only the new entry reaches the plugin.
    const more = [p("/media/a.txt"), p("/media/b.txt")];
    expect(unwrap(await useCase.execute(OWNER_IDENTITY, "movies", COLUMN, more))).toEqual([2001, 2001]);
    expect(calls.at(-1)).toMatchObject({ entries: [{ path: p("/media/b.txt") }] });
    expect(calls).toHaveLength(2);
  });

  // The plugin computes as the caller (its user store, user settings): values are per user (M5-30).
  it("keeps one user's values from another", async () => {
    const guest: UserIdentity = { id: "guest" as UserId, displayName: "Guest" };
    const { useCase, calls } = await setup((call, identity) =>
      call.method === "columns.compute" ? call.entries.map(() => identity.id) : [],
    );
    const paths = [p("/media/a.txt")];
    const column = "movies.genre";
    expect(unwrap(await useCase.execute(OWNER_IDENTITY, "movies", column, paths))).toEqual(["owner"]);
    expect(unwrap(await useCase.execute(guest, "movies", column, paths))).toEqual(["guest"]);
    expect(unwrap(await useCase.execute(OWNER_IDENTITY, "movies", column, paths))).toEqual(["owner"]);
    expect(calls).toHaveLength(2);
  });

  it("refuses an undeclared column, too many entries and a wrong number of values", async () => {
    const { useCase } = await setup(() => [1, 2]);
    const unknown = await useCase.execute(OWNER_IDENTITY, "movies", "movies.other", [p("/media/a.txt")]);
    expect(unknown.ok ? undefined : unknown.error.code).toBe("NOT_FOUND");
    const many = Array.from({ length: MAX_COLUMN_BATCH + 1 }, () => p("/media/a.txt"));
    const tooMany = await useCase.execute(OWNER_IDENTITY, "movies", COLUMN, many);
    expect(tooMany.ok ? undefined : tooMany.error.code).toBe("VALIDATION_ERROR");
    const wrong = await useCase.execute(OWNER_IDENTITY, "movies", COLUMN, [p("/media/a.txt")]);
    expect(wrong.ok ? undefined : wrong.error.code).toBe("PLUGIN_ERROR");
    const missing = await useCase.execute(OWNER_IDENTITY, "movies", COLUMN, [p("/media/none.txt")]);
    expect(missing.ok ? undefined : missing.error.code).toBe("NOT_FOUND");
  });

  it("passes a plugin failure on and computes nothing for a disabled plugin", async () => {
    const failing = await setup(() => "fails");
    const failed = await failing.useCase.execute(OWNER_IDENTITY, "movies", COLUMN, [p("/media/a.txt")]);
    expect(failed.ok ? undefined : failed.error.code).toBe("PLUGIN_ERROR");
    const { useCase, plugins, calls } = await setup(() => [1]);
    unwrap(await plugins.disable("movies"));
    const disabled = await useCase.execute(OWNER_IDENTITY, "movies", COLUMN, [p("/media/a.txt")]);
    expect(disabled.ok ? undefined : disabled.error.code).toBe("PLUGIN_ERROR");
    expect(calls).toEqual([]);
  });
});
