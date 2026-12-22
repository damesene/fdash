import type { WellKnownCommandCategory } from "@fdash-app/contracts";
import type { CommandIcon } from "../../commands/command-icons.ts";

/**
 * How fdash draws its well-known categories (`WELL_KNOWN_COMMAND_CATEGORIES` in contracts names
 * them): a translated title and an icon by meaning. They win over any plugin's declaration. A new
 * well-known category is one id in contracts plus one entry here (the type requires it).
 */
export const WELL_KNOWN_CATEGORY_LOOKS: Readonly<
  Record<WellKnownCommandCategory, { readonly titleKey: string; readonly icon: CommandIcon }>
> = {
  archive: { titleKey: "commandCategories.archive", icon: "archive" },
  checksum: { titleKey: "commandCategories.checksum", icon: "checksum" },
};
