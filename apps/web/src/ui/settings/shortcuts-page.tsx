import { Button, SettingSection, type TextRange } from "@fdash-app/ui-kit";
import { type KeymapBindings, nameCollator, type ShortcutCommand, sameOverrides } from "@fdash-app/web-core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShortcutEditor } from "../../features/settings/use-shortcut-editor.ts";
import { ShortcutRow } from "./shortcut-row.tsx";

export interface ShortcutsPageProps {
  /** Every command of the registry with its translated title. */
  readonly commands: readonly ShortcutCommand[];
  /** The user's stored `keymap` (overrides of the defaults). */
  readonly keymap: KeymapBindings;
  /** Stores the overrides in the user settings. */
  readonly onSave: (keymap: Record<string, string[]>) => void;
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
  const { keymap } = props;
  const own = useRef(keymap);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (sameOverrides(keymap, own.current)) return;
    own.current = keymap;
    setRound((before) => before + 1);
  }, [keymap]);
  return (
    <ShortcutList
      key={round}
      {...props}
      onSave={(overrides) => {
        own.current = overrides;
        props.onSave(overrides);
      }}
    />
  );
}

function ShortcutList({ commands, keymap, onSave, only }: ShortcutsPageProps) {
  const { t, i18n } = useTranslation();
  const compare = useMemo(() => nameCollator(i18n.language).compare, [i18n.language]);
  const editor = useShortcutEditor(keymap, commands, compare);
  const { overrides } = editor;
  const saved = useRef(overrides);
  useEffect(() => {
    if (sameOverrides(overrides, saved.current)) return;
    saved.current = overrides;
    onSave(overrides);
  });
  const titleOf = (commandId: string) =>
    commands.find((command) => command.id === commandId)?.title ?? commandId;
  const shown = (commandId: string) => only === undefined || only.has(commandId);
  return (
    <>
      {only === undefined ? (
        <div className="flex items-start gap-4 pt-4">
          <p className="m-0 min-w-0 flex-1 text-sm text-muted-fg">{t("shortcuts.tabHelp")}</p>
          <Button disabled={Object.keys(overrides).length === 0} onClick={editor.resetAll}>
            {t("shortcuts.resetAll")}
          </Button>
        </div>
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
              />
            ))}
          </SettingSection>
        ))}
    </>
  );
}
