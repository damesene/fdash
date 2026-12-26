import {
  decodeActionBarOrder,
  type EntryChanges,
  encodeActionBarOrder,
  type ShortcutCommand,
  sameActionBarOrder,
  valuesIn,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { ActionBarMove } from "./action-bar-page.tsx";
import { savingId } from "./scope.ts";
import type { AppSettings } from "./use-app-settings.ts";

/**
 * Saves the shortcuts of these commands, `null` putting all of them back. Each command fails for itself; a later change
 * of it, or of all, takes the place of the one that failed.
 */
export function saveShortcuts(
  t: TFunction,
  { scope, save }: AppSettings,
  commands: readonly ShortcutCommand[],
  changes: EntryChanges<readonly string[]>,
): void {
  const ofPage = savingId(scope, "keymap ");
  const ids = Object.keys(changes ?? {}).sort();
  const names = ids.map((id) => commands.find((command) => command.id === id)?.title ?? id);
  save(
    {
      id: `${ofPage}${ids.join(" ")}`,
      place: {
        ...{ category: "shortcuts", target: scope.target, hasRow: false },
        name: names.length === 0 ? t("shortcuts.title") : names.join(", "),
      },
      replaces: (other) =>
        other.startsWith(ofPage) &&
        (changes === null ||
          other
            .slice(ofPage.length)
            .split(" ")
            .some((id) => ids.includes(id))),
    },
    { keymap: changes },
  );
}

/** Saves a move in the lists of the action bar, made on what they are when it is sent; `null` puts them back. */
export function saveActionBar(
  t: TFunction,
  { scope: { target }, save }: AppSettings,
  move: ActionBarMove | null,
  onEnd?: (stored: boolean) => void,
): void {
  const place = { category: "actionBar", target, hasRow: false, name: t("actionBarSettings.title") } as const;
  save(
    { id: savingId({ target }, "actionBar"), place },
    move === null
      ? { actionBar: null }
      : (latest) => {
          const now = decodeActionBarOrder(valuesIn(latest, target).actionBar);
          const next = move(now);
          return sameActionBarOrder(next, now) ? {} : { actionBar: encodeActionBarOrder(next) };
        },
    onEnd,
  );
}
