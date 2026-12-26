import { Button, SettingNote, type SettingRowProps, Tag } from "@fdash-app/ui-kit";

export interface PageResetProps extends Pick<SettingRowProps, "mark" | "note"> {
  /** What the page is about. */
  readonly help: string;
  readonly reset: { readonly text: string; readonly disabled: boolean; readonly onReset: () => void };
}

/** The top of a page that is one setting as a whole: what it is, whether the phone has its own, and the way back. */
export function PageReset({ help, mark, note, reset }: PageResetProps) {
  return (
    <div className="flex items-start gap-4 pt-4">
      <div className="min-w-0 flex-1">
        <p className="m-0 text-sm text-muted-fg">{help}</p>
        {mark === undefined && note === undefined ? null : (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {mark === undefined ? null : <Tag text={mark} tone="accent" />}
            {note === undefined ? null : <SettingNote {...note} />}
          </div>
        )}
      </div>
      <Button disabled={reset.disabled} onClick={reset.onReset}>
        {reset.text}
      </Button>
    </div>
  );
}
