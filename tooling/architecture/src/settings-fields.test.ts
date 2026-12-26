import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { USER_SETTING_FIELDS } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { SETTINGS_EDITOR_FILES, settingsFieldViolations } from "./settings-fields.ts";

/** The settings draw the web-core settings table (m6-change-amplification B1). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const keys = USER_SETTING_FIELDS.map((field) => field.key);

describe("settings fields", () => {
  it("are never named by the settings editor", () => {
    const violations = SETTINGS_EDITOR_FILES.flatMap((file) =>
      settingsFieldViolations(file, readFileSync(join(repo, file), "utf8"), keys),
    );
    expect(violations).toEqual([]);
  });

  it("fails on a field or a select option spelt out in the window", () => {
    const dialog = [
      "const [theme, setTheme] = useState(draft?.theme ?? settings.theme);",
      "const patch = { ...(showHidden === settings.showHidden ? {} : { showHidden }) };",
      "const changed = device.layout !== deviceSettings.layout;",
      'const view = <Select><option value="dark">Dark</option></Select>;',
    ].join("\n");
    const violations = settingsFieldViolations("apps/web/src/ui/settings/app-setting-rows.tsx", dialog, keys);
    expect(new Set(violations.map((violation) => violation.split(": ")[0]))).toEqual(
      new Set([1, 2, 3, 4].map((line) => `apps/web/src/ui/settings/app-setting-rows.tsx:${line}`)),
    );
    expect(violations).toContain(
      'apps/web/src/ui/settings/app-setting-rows.tsx:1: names the setting "theme"; add it to the web-core settings fields instead',
    );
    expect(violations).toContain(
      "apps/web/src/ui/settings/app-setting-rows.tsx:4: spells out a select option; settings options are data in the web-core settings fields",
    );
    // Other files may read settings (the shell reads the theme); the generic control draws options.
    expect(settingsFieldViolations("apps/web/src/ui/app-shell.tsx", dialog, keys)).toEqual([]);
    expect(
      settingsFieldViolations("apps/web/src/ui/settings/setting-item.tsx", "<option value={v} />", keys),
    ).toEqual([]);
  });
});
