import type { IconName } from "@fdash/ui-kit";
import { type CommandIcon, commandIcon } from "@fdash/web-core";

/**
 * A command's icon as ui-kit draws it (owner decision 2026-12-20: every action has an icon and a
 * title). The command names its icon in web-core; the assignment below fails to compile if web-core
 * names an icon ui-kit does not know, and `command-icon.test.ts` checks the same at run time.
 */
export function iconOf(command: { readonly icon?: CommandIcon } | undefined): IconName {
  const icon: IconName = commandIcon(command);
  return icon;
}
