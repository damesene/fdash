import { Button, Dialog, DialogActions, FieldGroup, Input } from "@fdash/ui-kit";
import { type KeymapBindings, nameCollator, type ShortcutCommand } from "@fdash/web-core";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useShortcutEditor } from "../features/settings/use-shortcut-editor.ts";
import { ShortcutRow } from "./shortcut-row.tsx";

export interface ShortcutsDialogProps {
  /** Every command of the registry with its translated title. */
  readonly commands: readonly ShortcutCommand[];
  /** The user's stored `keymap` (overrides of the defaults). */
  readonly keymap: KeymapBindings;
  readonly saving: boolean;
  /** Stores the overrides in the user settings; the keymap applies once they are saved. */
  readonly onSave: (keymap: Record<string, string[]>) => void;
  readonly onClose: () => void;
}

/**
 * The keyboard shortcuts page (owner decision 2026-12-20): every command in its group with its
 * chords, a search over titles and chords, recording, conflicts, chords the browser keeps, reset
 * per command and for all. The model is web-core's `ShortcutEditor`; this only draws it.
 */
export function ShortcutsDialog({ commands, keymap, saving, onSave, onClose }: ShortcutsDialogProps) {
  const { t, i18n } = useTranslation();
  const compare = useMemo(() => nameCollator(i18n.language).compare, [i18n.language]);
  const editor = useShortcutEditor(keymap, commands, compare);
  const titleOf = (commandId: string) =>
    commands.find((command) => command.id === commandId)?.title ?? commandId;
  return (
    <Dialog title={t("shortcuts.title")} onClose={onClose}>
      <form
        className="grid min-w-0 gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(editor.overrides);
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Input
            data-autofocus
            type="search"
            aria-label={t("shortcuts.search")}
            placeholder={t("shortcuts.search")}
            value={editor.query}
            onChange={(event) => editor.setQuery(event.target.value)}
            className="flex-1 basis-48"
          />
          <Button onClick={editor.resetAll}>{t("shortcuts.resetAll")}</Button>
        </div>
        {editor.sections.length === 0 ? <p className="m-0 text-muted-fg">{t("shortcuts.noMatch")}</p> : null}
        {editor.sections.map((section) => (
          <FieldGroup key={section.group} label={t(`shortcuts.groups.${section.group}`)} boxed>
            <ul className="m-0 grid list-none gap-2 p-0">
              {section.rows.map((row) => (
                <ShortcutRow
                  key={row.commandId}
                  t={t}
                  row={row}
                  notice={editor.notice?.commandId === row.commandId ? editor.notice : null}
                  titleOf={titleOf}
                  editor={editor}
                />
              ))}
            </ul>
          </FieldGroup>
        ))}
        <DialogActions>
          <Button onClick={onClose}>{t("shortcuts.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={saving || !editor.changed}>
            {t("shortcuts.save")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
