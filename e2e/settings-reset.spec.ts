import { expect, test } from "./fixtures/test.ts";
import { patchSettings, resetSettings } from "./fixtures/work-root.ts";

/** What one test stores in the settings never reaches the next: `resetSettings` runs before each. */
test("the reset puts back the settings of every device and those of phones", async ({ request }) => {
  const read = async (): Promise<unknown> => {
    const { settings, sets } = (await (await request.get("/api/v1/me/settings")).json()) as {
      settings: unknown;
      sets: unknown;
    };
    return { settings, sets };
  };
  const defaults = await read();
  await patchSettings(request, { theme: "dark", layout: "single", touchDrop: "move" });
  await patchSettings(request, { density: "comfortable", showHidden: true }, "phone");
  expect(await read()).toMatchObject({
    settings: { theme: "dark", layout: "single" },
    sets: { phone: { density: "comfortable", showHidden: true } },
  });
  await resetSettings(request);
  expect(await read()).toEqual(defaults);
  expect(defaults).toMatchObject({ settings: { theme: "system", layout: "auto" }, sets: { phone: {} } });
});
