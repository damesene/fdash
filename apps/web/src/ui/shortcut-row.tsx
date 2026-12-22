import { Button, Keycap, KeyRecorder } from "@fdash-app/ui-kit";
import type { ShortcutRow as Row, ShortcutNotice } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { useShortcutEditor } from "../features/settings/use-shortcut-editor.ts";

export interface ShortcutRowProps {
  readonly t: TFunction;
  readonly row: Row;
  /** The editor's notice when it is about this row. */
  readonly notice: ShortcutNotice | null;
  readonly titleOf: (commandId: string) => string;
  readonly editor: ReturnType<typeof useShortcutEditor>;
}

/**
 * One command of the keyboard shortcuts page: its title, its chords as keycaps (each removable),
 * "Add shortcut", "Reset" when it differs from the defaults, and what the last recorded chord
 * needs: a conflict to answer or a chord the browser keeps.
 */
export function ShortcutRow({ t, row, notice, titleOf, editor }: ShortcutRowProps) {
  const names = (ids: readonly string[]) => ids.map(titleOf).join(", ");
  return (
    <li>
      <fieldset className="m-0 grid min-w-0 gap-1 border-0 border-b border-border p-0 pb-2">
        <legend className="float-left mb-1 p-0 font-medium">{row.title}</legend>
        <div className="clear-both flex flex-wrap items-center gap-1">
          {row.chords.length === 0 ? (
            <span className="text-sm text-muted-fg">{t("shortcuts.none")}</span>
          ) : null}
          <ul
            aria-label={t("shortcuts.keys")}
            className="m-0 flex list-none flex-wrap gap-1 p-0 empty:hidden"
          >
            {row.chords.map((chord) => (
              <li key={chord}>
                <Keycap
                  chord={chord}
                  remove={{
                    label: t("shortcuts.remove", { chord }),
                    onRemove: () => editor.remove(row.commandId, chord),
                  }}
                />
              </li>
            ))}
          </ul>
          <KeyRecorder
            label={t("shortcuts.add")}
            recordingLabel={t("shortcuts.recording")}
            recording={row.recording}
            onStart={() => editor.startRecording(row.commandId)}
            onCancel={editor.cancelRecording}
            onKey={editor.recordKey}
          />
          {row.changed ? (
            <Button size="sm" variant="ghost" onClick={() => editor.reset(row.commandId)}>
              {t("shortcuts.reset")}
            </Button>
          ) : null}
        </div>
        {row.conflicts.map(({ chord, others }) => (
          <p key={chord} className="m-0 text-sm text-muted-fg">
            {t("shortcuts.alsoUsed", { chord, commands: names(others) })}
          </p>
        ))}
        {notice === null ? null : (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-sm bg-notice-bg px-2 py-1 text-sm"
          >
            <span className="min-w-0 flex-1">
              {notice.kind === "conflict"
                ? t("shortcuts.conflict", { chord: notice.chord, commands: names(notice.others) })
                : t("shortcuts.reserved", { chord: notice.chord })}
            </span>
            {notice.kind === "conflict" ? (
              <>
                <Button size="sm" variant="primary" onClick={editor.replace}>
                  {t("shortcuts.replace")}
                </Button>
                <Button size="sm" onClick={editor.keep}>
                  {t("shortcuts.keep")}
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={editor.dismiss}>
                {t("shortcuts.dismiss")}
              </Button>
            )}
          </div>
        )}
      </fieldset>
    </li>
  );
}
