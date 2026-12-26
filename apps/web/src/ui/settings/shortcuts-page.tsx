import { SettingSection, type TextRange } from "@fdash-app/ui-kit";
import {
  type EntryChanges,
  type KeymapIn,
  keymapChanges,
  knownOverrides,
  nameCollator,
  type ShortcutCommand,
  type ShortcutRow as ShortcutRowModel,
  sameOverrides,
} from "@fdash-app/web-core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShortcutEditor } from "../../features/settings/use-shortcut-editor.ts";
import { PageReset } from "./page-reset.tsx";
import { rowDifference, type SettingsScope } from "./scope.ts";
import { ShortcutRow } from "./shortcut-row.tsx";

export interface ShortcutsPageProps {
  /** Every command of the registry with its translated title. */
  readonly commands: readonly ShortcutCommand[];
  /** The shortcuts of the values shown: what they start from and what is changed. */
  readonly keymap: KeymapIn;
  readonly scope: SettingsScope;
  /** Stores the changes of these commands; `null` puts all of them back. */
  readonly onSave: (changes: EntryChanges<readonly string[]>) => void;
  /** Only these commands, found by a search, with the part of the title to mark; the page's own texts are left out. */
  readonly only?: ReadonlyMap<string, TextRange | undefined>;
}

/**
 * The keyboard shortcuts page (owner decision 2026-12-20): every command in its group with its chords, recording,
 * conflicts, chords the browser keeps, reset per command and for all. Every change is saved at once. The model is
 * web-core's `ShortcutEditor`, which starts again when the stored keys are not what it left (changed in another
 * window, or not saved).
 */
export function ShortcutsPage(props: ShortcutsPageProps) {
  const { scope, commands } = props;
  const { base, overrides: stored } = props.keymap;
  // Those of commands that no longer exist are none of this page's.
  const keymap = useMemo(
    () => knownOverrides(base, stored, (id) => commands.some((command) => command.id === id)),
    [base, stored, commands],
  );
  const own = useRef(keymap);
  const from = useRef(base);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (sameOverrides(keymap, own.current) && sameOverrides(base, from.current)) return;
    own.current = keymap;
    from.current = base;
    setRound((before) => before + 1);
  }, [keymap, base]);
  return (
    <ShortcutList
      key={`${scope.target} ${round}`}
      {...props}
      keymap={{ ...props.keymap, overrides: keymap }}
      onSave={(changes, overrides) => {
        own.current = overrides;
        props.onSave(changes);
      }}
    />
  );
}

interface ShortcutListProps extends Omit<ShortcutsPageProps, "onSave"> {
  /** The changes and what they leave changed. */
  readonly onSave: (changes: EntryChanges<readonly string[]>, overrides: KeymapIn["overrides"]) => void;
}

function ShortcutList({ commands, keymap, scope, onSave, only }: ShortcutListProps) {
  const { t, i18n } = useTranslation();
  const compare = useMemo(() => nameCollator(i18n.language).compare, [i18n.language]);
  const editor = useShortcutEditor(keymap, commands, compare);
  const { overrides } = editor;
  const saved = useRef(overrides);
  const isResetAll = useRef(false);
  useEffect(() => {
    if (sameOverrides(overrides, saved.current)) return;
    const changes = isResetAll.current ? null : keymapChanges(saved.current, overrides);
    isResetAll.current = false;
    saved.current = overrides;
    onSave(changes, overrides);
  });
  const titleOf = (commandId: string) =>
    commands.find((command) => command.id === commandId)?.title ?? commandId;
  const keysText = (chords: readonly string[]) =>
    chords.length === 0 ? t("shortcuts.none") : chords.join(", ");
  /** What the other values have where the two differ. */
  const otherOf = ({ commandId, changed }: ShortcutRowModel) => {
    const isOwn = scope.target !== "everywhere";
    const chords = !isOwn ? keymap.phone[commandId] : changed ? (keymap.base[commandId] ?? []) : undefined;
    return chords === undefined
      ? {}
      : { other: { target: isOwn ? ("everywhere" as const) : ("phone" as const), value: keysText(chords) } };
  };
  const shown = (commandId: string) => only === undefined || only.has(commandId);
  return (
    <>
      {only === undefined ? (
        <PageReset
          help={t("shortcuts.tabHelp")}
          reset={{
            text: t("shortcuts.resetAll"),
            disabled: Object.keys(overrides).length === 0,
            onReset: () => {
              isResetAll.current = true;
              editor.resetAll();
            },
          }}
        />
      ) : null}
      {editor.sections
        .map(({ group, rows }) => ({ group, rows: rows.filter((row) => shown(row.commandId)) }))
        .filter(({ rows }) => rows.length > 0)
        .map(({ group, rows }) => (
          <SettingSection
            key={group}
            title={`${only === undefined ? "" : `${t("shortcuts.title")} › `}${t(`shortcuts.groups.${group}`)}`}
          >
            {rows.map((row) => (
              <ShortcutRow
                key={row.commandId}
                t={t}
                row={row}
                found={only?.get(row.commandId)}
                notice={editor.notice?.commandId === row.commandId ? editor.notice : null}
                titleOf={titleOf}
                editor={editor}
                difference={rowDifference(
                  t,
                  scope,
                  row.title,
                  { changed: row.changed, ...otherOf(row) },
                  () => editor.reset(row.commandId),
                )}
              />
            ))}
          </SettingSection>
        ))}
    </>
  );
}
