import { type FormSchema, OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { PluginManager } from "../plugins/plugin-manager.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginSettingsRepository,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { GetPluginSettings, UpdatePluginSettings } from "./plugin-settings.ts";

const SETTINGS: FormSchema = {
  type: "object",
  properties: {
    apiKey: { type: "string", secret: true },
    folderTemplate: { type: "string", default: "{title} ({year})", minLength: 1 },
    retries: { type: "integer", minimum: 0, maximum: 5 },
  },
  required: ["folderTemplate"],
};

async function setup() {
  const manifest = testPluginManifest("movies");
  const plugins = new PluginManager({
    discovery: new InMemoryPluginDiscovery([
      discovered({ ...manifest, contributes: { ...manifest.contributes, settings: SETTINGS } }),
      discovered(testPluginManifest("plain")),
    ]),
    state: new InMemoryPluginStateRepository(),
    events: new RecordingEventPublisher(),
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
  });
  unwrap(await plugins.load());
  const pluginSettings = new InMemoryPluginSettingsRepository();
  const deps = { plugins, access: new FixedAccessPolicy("allow"), pluginSettings };
  return { get: new GetPluginSettings(deps), update: new UpdatePluginSettings(deps), pluginSettings };
}

describe("plugin settings", () => {
  it("stores a secret but never answers it, only whether it is set", async () => {
    const { get, update, pluginSettings } = await setup();
    expect(unwrap(await get.execute(OWNER_IDENTITY, "movies"))).toEqual({
      pluginId: "movies",
      revision: 0,
      schema: SETTINGS,
      values: {},
      secrets: { apiKey: false },
    });
    const saved = unwrap(
      await update.execute(OWNER_IDENTITY, "movies", { set: { apiKey: "s3cret", retries: 2 }, clear: [] }, 0),
    );
    expect(saved).toMatchObject({ revision: 1, values: { retries: 2 }, secrets: { apiKey: true } });
    expect(JSON.stringify(saved)).not.toContain("s3cret");
    expect(JSON.stringify(unwrap(await get.execute(OWNER_IDENTITY, "movies")))).not.toContain("s3cret");
    // Plugin code reads the secret (through `settings.get`).
    expect(unwrap(await pluginSettings.get("movies")).value).toEqual({ apiKey: "s3cret", retries: 2 });
    const cleared = unwrap(
      await update.execute(OWNER_IDENTITY, "movies", { set: {}, clear: ["apiKey", "retries"] }, 1),
    );
    expect(cleared).toMatchObject({ revision: 2, values: {}, secrets: { apiKey: false } });
  });

  it("refuses values the schema does not allow and a stale revision, storing nothing", async () => {
    const { update, pluginSettings } = await setup();
    const invalid = await update.execute(
      OWNER_IDENTITY,
      "movies",
      { set: { retries: 9, other: 1 }, clear: ["nothing"] },
      0,
    );
    expect(invalid.ok ? undefined : invalid.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { problems: [{ key: "nothing", message: "Unknown field" }] },
    });
    const range = await update.execute(OWNER_IDENTITY, "movies", { set: { retries: 9 }, clear: [] }, 0);
    expect(range.ok ? undefined : range.error.details?.problems).toEqual([
      { key: "retries", message: "At most 5" },
    ]);
    const empty = await update.execute(
      OWNER_IDENTITY,
      "movies",
      { set: { folderTemplate: "" }, clear: [] },
      0,
    );
    expect(empty.ok ? undefined : empty.error.code).toBe("VALIDATION_ERROR");
    unwrap(await update.execute(OWNER_IDENTITY, "movies", { set: { retries: 1 }, clear: [] }, 0));
    const stale = await update.execute(OWNER_IDENTITY, "movies", { set: { retries: 3 }, clear: [] }, 0);
    expect(stale.ok ? undefined : stale.error).toMatchObject({
      code: "CONFLICT",
      details: { currentRevision: 1 },
    });
    expect(unwrap(await pluginSettings.get("movies")).value).toEqual({ retries: 1 });
  });

  it("a plugin without settings has none to read or change", async () => {
    const { get, update } = await setup();
    const read = await get.execute(OWNER_IDENTITY, "plain");
    expect(read.ok ? undefined : read.error.code).toBe("NOT_FOUND");
    const changed = await update.execute(OWNER_IDENTITY, "plain", { set: {}, clear: [] }, 0);
    expect(changed.ok ? undefined : changed.error.code).toBe("NOT_FOUND");
  });
});
