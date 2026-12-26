import type { PluginDto, UserSettingsDto } from "@fdash-app/contracts";
import type { InputMode } from "../../layout/layout-policy.ts";
import { fileTypeTable } from "../../plugins/file-types.ts";
import { viewersFor } from "../../plugins/viewers.ts";
import type { SettingsTarget } from "../settings-sets.ts";
import type { StoredUserSettings } from "../stored-user-settings.ts";
import type { AppSettingRow, SettingChoice } from "./setting-row.ts";

/** The value of an extension without a chosen viewer: fdash decides. */
const NONE = "";

export interface ViewerRowsQuery {
  readonly plugins: readonly PluginDto[];
  readonly input: InputMode;
  readonly stored: StoredUserSettings;
  readonly target: SettingsTarget;
}

/**
 * The viewers the user chose for good ("Always use for .log"), one row per extension that has one Everywhere or for
 * the phone. For the phone "no choice" is offered only where Everywhere has none either: a set cannot say it.
 */
export function viewerRows({ plugins, input, stored, target }: ViewerRowsQuery): readonly AppSettingRow[] {
  const everywhere = stored.settings.defaultViewers;
  const extensions = Object.keys({ ...everywhere, ...stored.sets.phone.defaultViewers }).sort();
  const fileTypes = fileTypeTable(plugins);
  return extensions.map((extension): AppSettingRow => {
    const { viewers } = viewersFor(plugins, { name: `file${extension}`, input, fileTypes, choices: {} });
    const offered = viewers.map(({ id, title }): SettingChoice => ({ value: id, text: { words: title } }));
    // One whose plugin is gone or off keeps its place, by its id.
    const chosen = [everywhere[extension], stored.sets.phone.defaultViewers?.[extension]];
    const gone = [...new Set(chosen)].filter(
      (id): id is string => id !== undefined && !viewers.some((viewer) => viewer.id === id),
    );
    const canBeNone = target === "everywhere" || everywhere[extension] === undefined;
    return {
      id: `viewer.${extension}`,
      label: { words: extension },
      control: {
        kind: "choice",
        options: [
          ...(canBeNone ? [{ value: NONE, text: { key: "fileTypes.automatic" } }] : []),
          ...offered,
          ...gone.map((id) => ({ value: id, text: { words: id } })),
        ],
      },
      read: (values) => values.defaultViewers[extension] ?? NONE,
      change: (values, value) =>
        typeof value === "string"
          ? { defaultViewers: withViewer(values.defaultViewers, extension, value) }
          : null,
      back: (values) => ({
        defaultViewers: withViewer(
          values.defaultViewers,
          extension,
          (target === "everywhere" ? undefined : everywhere[extension]) ?? NONE,
        ),
      }),
      isIn: (set) => set.defaultViewers?.[extension] !== undefined,
      applies: () => true,
    };
  });
}

function withViewer(
  viewers: UserSettingsDto["defaultViewers"],
  extension: string,
  id: string,
): UserSettingsDto["defaultViewers"] {
  const { [extension]: _, ...others } = viewers;
  return id === NONE ? others : { ...others, [extension]: id };
}
