import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEVICE_SETTING_FIELDS, USER_SETTING_FIELDS } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { SETTINGS_EDITOR_FILES, settingsFieldViolations } from "./settings-fields.ts";

/** The settings dialog draws the web-core settings tables (m6-change-amplification B1). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const keys = [...USER_SETTING_FIELDS, ...DEVICE_SETTING_FIELDS].map((field) => field.key);

describe("settings fields", () => {
  it("are never named by the settings editor", () => {
    const violations = SETTINGS_EDITOR_FILES.flatMap((file) =>
      settingsFieldViolations(file, readFileSync(join(repo, file), "utf8"), keys),
    );
    expect(violations).toEqual([]);
  });

  it("fails on a field spelt out in the dialog, its draft or a select option", () => {
    const dialog = [
      "const [theme, setTheme] = useState(draft?.theme ?? settings.theme);",
      "const patch = { ...(showHidden === settings.showHidden ? {} : { showHidden }) };",
      "const changed = device.layout !== deviceSettings.layout;",
      'const view = <Select><option value="dark">Dark</option></Select>;',
    ].join("\n");
    const violations = settingsFieldViolations("apps/web/src/ui/settings-dialog.tsx", dialog, keys);
    expect(new Set(violations.map((violation) => violation.split(": ")[0]))).toEqual(
      new Set([1, 2, 3, 4].map((line) => `apps/web/src/ui/settings-dialog.tsx:${line}`)),
    );
    expect(violations).toContain(
      'apps/web/src/ui/settings-dialog.tsx:1: names the setting "theme"; add it to the web-core settings fields instead',
    );
    expect(violations).toContain(
      "apps/web/src/ui/settings-dialog.tsx:4: spells out a select option; settings options are data in the web-core settings fields",
    );
    const draft = "export interface SettingsDraft { readonly dateFormat: string }";
    expect(
      settingsFieldViolations("apps/web/src/features/settings/settings-draft.ts", draft, keys),
    ).toHaveLength(1);
    // Other files may read settings (the shell reads the theme); the generic control draws options.
    expect(settingsFieldViolations("apps/web/src/ui/app-shell.tsx", dialog, keys)).toEqual([]);
    expect(
      settingsFieldViolations("apps/web/src/ui/setting-field.tsx", "<option value={v} />", keys),
    ).toEqual([]);
  });
});
