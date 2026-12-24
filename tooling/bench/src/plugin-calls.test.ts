import { describe, expect, it } from "vitest";
import { missingPlugin } from "./plugin-calls.ts";
import type { BenchContext } from "./scenario.ts";
import { pluginProcessScenarios } from "./scenarios/plugin-processes.ts";

interface FakePlugin {
  readonly id: string;
  readonly status: string;
  readonly reason?: string;
}

const NOT_BUILT = { status: "failed", reason: "The server entry 'dist/server.js' is missing" };

/** A core with these plugins, and what was asked of it. */
function core(...plugins: readonly FakePlugin[]) {
  const asked: string[] = [];
  const call = async (route: string, request?: { readonly params: { readonly id: string } }) => {
    if (route === "listPlugins") return { plugins };
    asked.push(`${route} ${request?.params.id}`);
    return {};
  };
  return { asked, context: { api: { call } } as unknown as BenchContext };
}

describe("missingPlugin", () => {
  const missing = (plugin: Omit<FakePlugin, "id">) =>
    missingPlugin(core({ id: "checksum", ...plugin }).context, "checksum");

  it("tells a plugin that is not there, not built or switched off", async () => {
    expect(await missingPlugin(core().context, "checksum")).toContain("has no 'checksum' plugin");
    expect(await missing(NOT_BUILT)).toContain("build plugins/checksum first");
    expect(await missing({ status: "disabled" })).toContain("disabled");
  });

  it("does not hide a plugin that is built but does not work", async () => {
    expect(await missing({ status: "enabled" })).toBeUndefined();
    expect(await missing({ status: "autoDisabled", reason: "It crashed" })).toBeUndefined();
    expect(await missing({ status: "failed", reason: "manifest.json is not valid JSON" })).toBeUndefined();
  });
});

it("a plugin's start is measured although another plugin is not built", async () => {
  const { asked, context } = core(
    { id: "checksum", ...NOT_BUILT },
    { id: "archive-zip", status: "autoDisabled" },
    { id: "renditions", status: "enabled" },
  );
  await pluginProcessScenarios.find(({ id }) => id === "plugin-start-renditions")?.before?.(context, 0);
  expect(asked).toEqual([
    "disablePlugin archive-zip",
    "enablePlugin archive-zip",
    "disablePlugin renditions",
    "enablePlugin renditions",
  ]);
});
