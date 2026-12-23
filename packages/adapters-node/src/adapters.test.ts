import type { CoreEvent } from "@fdash-app/application";
import { RecordingLogger } from "@fdash-app/application/testing";
import { OWNER_IDENTITY, type RootId, type UserId, unwrap, type VfsPath } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { InProcessEventBus } from "./events/in-process-event-bus.ts";
import { SingleUserIdentityProvider } from "./identity/single-user-identity-provider.ts";
import { ProcessExitLifecycle, RESTART_EXIT_CODE } from "./system/process-exit-lifecycle.ts";
import { UuidV7IdGenerator } from "./system/uuid-v7-id-generator.ts";
import { LocalRootRegistry } from "./vfs/local-root-registry.ts";

describe("SingleUserIdentityProvider", () => {
  it("always answers the owner and ignores identity headers", async () => {
    const provider = new SingleUserIdentityProvider();
    expect(unwrap(await provider.identify({ headers: { "remote-user": ["mallory"] } }))).toEqual(
      OWNER_IDENTITY,
    );
  });
});

describe("UuidV7IdGenerator", () => {
  it("produces unique UUIDv7 strings", () => {
    const generator = new UuidV7IdGenerator();
    const ids = Array.from({ length: 50 }, () => generator.next());
    expect(new Set(ids).size).toBe(50);
    for (const id of ids)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("sorts ids by creation time at millisecond resolution", async () => {
    const generator = new UuidV7IdGenerator();
    const first = generator.next();
    await new Promise((resolve) => setTimeout(resolve, 3));
    const second = generator.next();
    expect(first < second).toBe(true);
  });
});

describe("InProcessEventBus", () => {
  it("delivers to every subscriber, isolates failures and supports unsubscribe", () => {
    const logger = new RecordingLogger();
    const bus = new InProcessEventBus(logger);
    const received: CoreEvent[] = [];
    bus.subscribe(() => {
      throw new Error("bad subscriber");
    });
    const unsubscribe = bus.subscribe((event) => received.push(event));
    const event: CoreEvent = { type: "settings.changed", userId: "owner" as UserId, revision: 1 };
    bus.publish(event);
    unsubscribe();
    bus.publish(event);
    expect(received).toEqual([event]);
    expect(logger.records.map((record) => record.level)).toEqual(["error", "error"]);
  });
});

describe("LocalRootRegistry", () => {
  const registry = new LocalRootRegistry(
    [
      { id: "media", path: "/data/media", writable: true, label: "Media" },
      { id: "backup", path: "/data/backup", writable: false },
    ],
    "linux",
  );

  it("lists roots in configuration order without exposing OS paths", () => {
    expect(
      registry.list().map(({ path, ...rest }) => ({ id: path.rootId, isRoot: path.isRoot, ...rest })),
    ).toEqual([
      {
        id: "media",
        isRoot: true,
        label: "Media",
        capabilities: {
          writable: true,
          caseSensitive: true,
          supportsSymlinks: true,
          supportsPosixPermissions: true,
          nameRules: { charset: "posix", requiresUtf8: false, maxLength: 255 },
        },
      },
      {
        id: "backup",
        isRoot: true,
        label: "backup",
        capabilities: {
          writable: false,
          caseSensitive: true,
          supportsSymlinks: true,
          supportsPosixPermissions: true,
          nameRules: { charset: "posix", requiresUtf8: false, maxLength: 255 },
        },
      },
    ]);
    expect(JSON.stringify(registry.list())).not.toContain("/data");
  });

  it("serves each known root through one local provider", () => {
    const unknown = registry.provider("nope" as RootId);
    const known = registry.provider("media" as RootId);
    expect(unknown.ok ? "" : unknown.error.code).toBe("NOT_FOUND");
    expect(known.ok && known.value.root.equals(registry.list()[0]?.path as VfsPath)).toBe(true);
    expect(registry.provider("media" as RootId)).toEqual(known);
  });

  it("derives capabilities from the platform", () => {
    const windows = new LocalRootRegistry([{ id: "c", path: "C:\\data", writable: true }], "win32");
    expect(windows.list()[0]?.capabilities).toMatchObject({
      caseSensitive: false,
      supportsSymlinks: false,
      nameRules: { charset: "windows", requiresUtf8: true, maxLength: 255 },
    });
    const mac = new LocalRootRegistry([{ id: "m", path: "/Volumes/m", writable: true }], "darwin");
    expect(mac.list()[0]?.capabilities.nameRules).toEqual({
      charset: "posix",
      requiresUtf8: true,
      maxLength: 255,
    });
  });

  it("takes probed name rules over the platform's, for an SMB share served from Linux (G45)", () => {
    const share = new LocalRootRegistry(
      [{ id: "nas", path: "/mnt/nas", writable: true }],
      "linux",
      new Map([["nas", { nameRules: { charset: "windows", requiresUtf8: true } }]]),
    );
    expect(share.list()[0]?.capabilities.nameRules).toEqual({
      charset: "windows",
      requiresUtf8: true,
      maxLength: 255,
    });
    expect(share.describeForWorker("nas")?.capabilities.nameRules?.charset).toBe("windows");
    const declared = new LocalRootRegistry(
      [{ id: "ro", path: "/mnt/ro", writable: false, windowsNames: true }],
      "linux",
    );
    // The declaration sets the character rules only; Linux does not require UTF-8.
    expect(declared.list()[0]?.capabilities.nameRules).toEqual({
      charset: "windows",
      requiresUtf8: false,
      maxLength: 255,
    });
  });
});

describe("ProcessExitLifecycle", () => {
  it("shuts down, then exits once with the restart code even if shutdown fails", async () => {
    const exits: number[] = [];
    const logger = new RecordingLogger();
    const lifecycle = new ProcessExitLifecycle({
      startId: "s1",
      shutdown: () => Promise.reject(new Error("db busy")),
      exit: (code) => exits.push(code),
      logger,
    });
    await lifecycle.restart();
    await lifecycle.restart();
    expect(exits).toEqual([RESTART_EXIT_CODE]);
    expect(RESTART_EXIT_CODE).toBe(75);
    expect(logger.records.some((record) => record.level === "error")).toBe(true);
  });
});
