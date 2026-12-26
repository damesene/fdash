import {
  Button,
  Keycap,
  KeyRecorder,
  SettingRow,
  type SettingRowProps,
  type TextRange,
} from "@fdash-app/ui-kit";
import type { ShortcutRow as Row, ShortcutNotice } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { useShortcutEditor } from "../../features/settings/use-shortcut-editor.ts";

export interface ShortcutRowProps {
  readonly t: TFunction;
  readonly row: Row;
  /** The part of the title a search found. */
  readonly found: TextRange | undefined;
  /** The editor's notice when it is about this row. */
  readonly notice: ShortcutNotice | null;
  readonly titleOf: (commandId: string) => string;
  readonly editor: ReturnType<typeof useShortcutEditor>;
  /** Its mark, the keys of the other values and the reset button, where it differs. */
  readonly difference: Pick<SettingRowProps, "mark" | "note" | "reset">;
}

/**
 * One command of the keyboard shortcuts page: its title, its chords as keycaps (each removable), a button that records
 * another, the reset button when it differs from the defaults, and below what the last recorded chord needs: a
 * conflict to answer or a chord the browser keeps.
 */
export function ShortcutRow({ t, row, found, notice, titleOf, editor, difference }: ShortcutRowProps) {
  const names = (ids: readonly string[]) => ids.map(titleOf).join(", ");
  return (
    <SettingRow
      label={row.title}
      found={found}
      controls="keys"
      {...difference}
      below={
        <>
          {row.conflicts.map(({ chord, others }) => (
            <p key={chord} className="m-0 pb-1 text-sm text-muted-fg">
              {t("shortcuts.alsoUsed", { chord, commands: names(others) })}
            </p>
          ))}
          {notice === null ? null : <Notice t={t} notice={notice} names={names} editor={editor} />}
        </>
      }
    >
      {row.chords.length === 0 ? <span className="text-sm text-muted-fg">{t("shortcuts.none")}</span> : null}
      <ul
        aria-label={t("shortcuts.keys")}
        className="m-0 flex list-none flex-wrap justify-end gap-1 p-0 empty:hidden"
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
    </SettingRow>
  );
}

function Notice({
  t,
  notice,
  names,
  editor,
}: Pick<ShortcutRowProps, "t" | "editor"> & {
  readonly notice: ShortcutNotice;
  readonly names: (ids: readonly string[]) => string;
}) {
  return (
    <div
      role="alert"
      className="mb-1 flex flex-wrap items-center gap-2 rounded-sm bg-notice-bg px-2 py-1 text-sm"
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
  );
}
