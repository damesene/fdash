import type { ReactNode } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";

/** A message of the status line: an info goes after a while, an error stays (web-core). */
export interface StatusNote {
  readonly kind: "info" | "error";
  readonly text: string;
  /** A button right after the text (Undo), named and labelled by `label`. */
  readonly action?: StatusNoteAction;
}

/** A message's button: its text, which also names it, and what a press does. */
interface StatusNoteAction {
  readonly label: string;
  readonly onAction: () => void;
}

/** The messages a status line carries (the phone's only line), or the desktop's band (`StatusBand`). */
export interface StatusLineMessages {
  /** The live region's accessible name ("Messages"). */
  readonly label: string;
  readonly note: StatusNote | null;
  /** The note takes the count's place (the count stays for screen readers); else it follows it. */
  readonly replacesCount: boolean;
  /** A press on the note opens what it is about (an error: the jobs list) and dismisses it. */
  readonly onOpen?: () => void;
  /** A small X after the note (at the band's end on a desktop), for a mouse. */
  readonly dismiss?: { readonly label: string; readonly onDismiss: () => void };
}

export interface StatusLineProps {
  /** What the line counts (a panel's items or selection), a live region of its own. */
  readonly count: ReactNode;
  readonly messages?: StatusLineMessages;
  /** At the line's end (the jobs button). */
  readonly end?: ReactNode;
}

const PADDING = "py-line-pad coarse:py-0.5";

/**
 * A panel's status line (owner decision 2026-12-21): a low line at the bottom with the count, the
 * app's current message (icon and text, cut with an ellipsis; an error in the danger colour) and
 * at its end the jobs button. Its buttons fill its height and are pressed within it.
 */
export function StatusLine({ count, messages, end }: StatusLineProps) {
  const note = messages?.note ?? null;
  const countHidden = note !== null && messages?.replacesCount === true;
  return (
    <div className={cn("flex min-w-0 items-stretch gap-2 px-2", LINE_SURFACE)}>
      <div className={cn("min-w-0 truncate", PADDING, countHidden ? "sr-only" : "shrink-0")}>{count}</div>
      {messages === undefined ? null : (
        <div role="status" aria-label={messages.label} className="flex min-w-0 flex-1 items-stretch gap-1">
          {note === null ? null : <Note note={note} messages={messages} />}
        </div>
      )}
      {messages === undefined ? <span className="flex-1" /> : null}
      {end}
    </div>
  );
}

/**
 * The line's surface. On coarse input it is at least tall enough for 24 px targets
 * (`--fd-line-min-height`, owner decision 2026-12-23), which its buttons fill.
 */
const LINE_SURFACE =
  "min-h-(--fd-line-min-height) border-t border-border bg-statusbar-bg text-muted-fg coarse:text-meta";

/**
 * The desktop's message band (owner decision 2026-12-21): the live region "Messages" laid over
 * both panels' status lines, from the left panel's left edge to the jobs button, which the layout
 * keeps beside it (`className` places it). While a message shows it draws the status line's
 * surface over the whole band, covering the counts and the divider under it, with the message
 * (cut with an ellipsis) at its start and an error's X at its end; while none shows it is empty,
 * transparent and lets presses through, so the counts show as before.
 */
export function StatusBand({
  messages,
  className,
}: {
  readonly messages: Omit<StatusLineMessages, "replacesCount">;
  readonly className?: string;
}) {
  const note = messages.note;
  return (
    <div
      role="status"
      aria-label={messages.label}
      className={cn(
        "flex min-w-0 items-stretch gap-1",
        note === null ? "pointer-events-none border-t border-transparent" : cn(LINE_SURFACE, "px-2"),
        className,
      )}
    >
      {note === null ? null : (
        <>
          <NoteBody note={note} onOpen={messages.onOpen} />
          {note.action === undefined ? null : <NoteAction {...note.action} />}
          <span className="flex-1" />
          {messages.dismiss === undefined ? null : <Dismiss {...messages.dismiss} />}
        </>
      )}
    </div>
  );
}

/** A piece of status line surface for the line's end (the desktop's jobs button, in its own column). */
export function StatusLineEnd({ children }: { readonly children: ReactNode }) {
  return <div className={cn("flex min-w-0 items-stretch pr-2", LINE_SURFACE)}>{children}</div>;
}

function Note({ note, messages }: { readonly note: StatusNote; readonly messages: StatusLineMessages }) {
  return (
    <>
      <NoteBody note={note} onOpen={messages.onOpen} />
      {note.action === undefined ? null : <NoteAction {...note.action} />}
      {messages.dismiss === undefined ? null : <Dismiss {...messages.dismiss} />}
    </>
  );
}

function NoteBody({
  note,
  onOpen,
}: {
  readonly note: StatusNote;
  readonly onOpen: (() => void) | undefined;
}) {
  const tone = note.kind === "error" ? "text-danger" : "text-fg";
  const body = (
    <>
      <Icon name={note.kind === "error" ? "error" : "info"} className="size-[1lh] shrink-0" />
      <span className="min-w-0 truncate">{note.text}</span>
    </>
  );
  return onOpen === undefined ? (
    <span className={cn("flex min-w-0 items-center gap-1", PADDING, tone)}>{body}</span>
  ) : (
    <Button variant="ghost" size="line" onClick={onOpen} className={cn("min-w-0 justify-start", tone)}>
      {body}
    </Button>
  );
}

function NoteAction({ label, onAction }: StatusNoteAction) {
  return (
    <Button
      variant="ghost"
      size="line"
      onClick={onAction}
      className="shrink-0 font-semibold underline underline-offset-2"
    >
      {label}
    </Button>
  );
}

function Dismiss({ label, onDismiss }: { readonly label: string; readonly onDismiss: () => void }) {
  return (
    <Button variant="ghost" size="line" aria-label={label} title={label} onClick={onDismiss}>
      <Icon name="dismiss" />
    </Button>
  );
}
