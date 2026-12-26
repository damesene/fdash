import {
  decodeActionBarOrder,
  type EntryChanges,
  encodeActionBarOrder,
  type SettingsEdit,
  type SettingsTarget,
  type ShortcutCommand,
  sameActionBarOrder,
  valuesIn,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { ActionBarMove } from "./action-bar-page.tsx";
import { savingId } from "./scope.ts";
import type { AppSettings } from "./use-app-settings.ts";

/**
 * Saves the shortcuts of these commands, `null` putting all of them back. Each command fails for itself: what a later
 * change is about is told no more, and not sent again, and the rest of the one that failed is.
 */
export function saveShortcuts(
  t: TFunction,
  { scope, save }: Pick<AppSettings, "scope" | "save">,
  commands: readonly ShortcutCommand[],
  changes: EntryChanges<readonly string[]>,
): void {
  const { target } = scope;
  const page = savingId(scope, "keymap");
  const idOf = (commandId: string) => `${page} ${commandId}`;
  const place = { category: "shortcuts", target, hasRow: false, name: t("shortcuts.title") } as const;
  if (changes === null) {
    const all = commands.map(({ id }) => id);
    save({ id: page, place, parts: { ids: [page, ...all.map(idOf)], nameOf: () => place.name } }, (ids) =>
      backExcept(
        all.filter((id) => !ids.includes(idOf(id))),
        target,
      ),
    );
    return;
  }
  const changed = Object.keys(changes);
  const titleOf = (id: string) => commands.find((command) => command.id === id)?.title ?? id;
  const nameOf = (ids: readonly string[]) =>
    changed
      .filter((id) => ids.includes(idOf(id)))
      .map(titleOf)
      .join(", ");
  save({ id: page, place, parts: { ids: changed.map(idOf), nameOf } }, (ids) => ({
    keymap: Object.fromEntries(Object.entries(changes).filter(([id]) => ids.includes(idOf(id)))),
  }));
}

/** Puts all shortcuts back but those of the commands that were changed since. */
function backExcept(changed: readonly string[], target: SettingsTarget): SettingsEdit {
  if (changed.length === 0) return { keymap: null };
  return ({ settings, sets }) => {
    const own = Object.keys((target === "everywhere" ? settings : sets[target]).keymap ?? {});
    return { keymap: Object.fromEntries(own.filter((id) => !changed.includes(id)).map((id) => [id, null])) };
  };
}

/** Saves a move in the lists of the action bar, made on what they are when it is sent; `null` puts them back. */
export function saveActionBar(
  t: TFunction,
  { scope: { target }, saveInTurn }: Pick<AppSettings, "scope" | "saveInTurn">,
  move: ActionBarMove | null,
  onEnd?: () => void,
): void {
  const place = { category: "actionBar", target, hasRow: false, name: t("actionBarSettings.title") } as const;
  saveInTurn(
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
