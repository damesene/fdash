import type { ListPluginSettingsResponseDto } from "@fdash-app/contracts";
import { patchPluginSettings, resetPluginSettings } from "./fixtures/plugin-settings.ts";
import { expect, test } from "./fixtures/test.ts";
import { patchSettings, resetSettings, storedSettings } from "./fixtures/work-root.ts";

/** What one test stores in the settings never reaches the next: `resetSettings` runs before each. */
test("the reset puts back the settings of every device and those of phones", async ({ request }) => {
  const defaults = await storedSettings(request);
  await patchSettings(request, { theme: "dark", layout: "single", touchDrop: "move" });
  await patchSettings(request, { density: "comfortable", showHidden: true }, "phone");
  expect(await storedSettings(request)).toMatchObject({
    settings: { theme: "dark", layout: "single" },
    sets: { phone: { density: "comfortable", showHidden: true } },
  });
  await resetSettings(request);
  expect(await storedSettings(request)).toEqual(defaults);
  expect(defaults).toMatchObject({ settings: { theme: "system", layout: "auto" }, sets: { phone: {} } });
});

test("the reset puts back the settings of the plugins, those for phones and the keys too", async ({
  request,
}) => {
  const read = async (): Promise<unknown> => {
    const { items } = (await (
      await request.get("/api/v1/plugins/settings")
    ).json()) as ListPluginSettingsResponseDto;
    return items.map(({ pluginId, settings: { values, sets, secrets } }) => ({
      pluginId,
      values,
      sets,
      secrets,
    }));
  };
  const defaults = await read();
  await patchPluginSettings(request, "e2e-demo", { greeting: "Hi", apiKey: "k-1" });
  await patchPluginSettings(request, "e2e-demo", { greeting: "Ahoy" }, "phone");
  expect(await read()).not.toEqual(defaults);
  await resetPluginSettings(request);
  expect(await read()).toEqual(defaults);
});
