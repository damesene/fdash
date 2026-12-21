import type { ReactNode } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";

/** A message of the status line: an info goes after a while, an error stays (web-core). */
export interface StatusNote {
  readonly kind: "info" | "error";
  readonly text: string;
}

/** The messages a status line carries (the right panel's on a desktop, the phone's only one). */
export interface StatusLineMessages {
  /** The live region's accessible name ("Messages"). */
  readonly label: string;
  readonly note: StatusNote | null;
  /** The note takes the count's place (the count stays for screen readers); else it follows it. */
  readonly replacesCount: boolean;
  /** A press on the note opens what it is about (an error: the jobs list) and dismisses it. */
  readonly onOpen?: () => void;
  /** A small X after the note, for a mouse. */
  readonly dismiss?: { readonly label: string; readonly onDismiss: () => void };
}

export interface StatusLineProps {
  /** What the line counts (a panel's items or selection), a live region of its own. */
  readonly count: ReactNode;
  readonly messages?: StatusLineMessages;
  /** At the line's end (the jobs button). */
  readonly end?: ReactNode;
}

const PADDING = "py-[0.2rem] coarse:py-0.5";

/**
 * A panel's status line (owner decision 2026-12-21): a low line at the bottom with the count, the
 * app's current message (icon and text, cut with an ellipsis; an error in the danger colour) and
 * at its end the jobs button. Its buttons fill its height and are pressed within it.
 */
export function StatusLine({ count, messages, end }: StatusLineProps) {
  const note = messages?.note ?? null;
  const countHidden = note !== null && messages?.replacesCount === true;
  return (
    <div className="flex min-w-0 items-stretch gap-2 border-t border-border bg-statusbar-bg px-2 text-muted-fg coarse:text-meta">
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

function Note({ note, messages }: { readonly note: StatusNote; readonly messages: StatusLineMessages }) {
  const tone = note.kind === "error" ? "text-danger" : "text-fg";
  const body = (
    <>
      <Icon name={note.kind === "error" ? "error" : "info"} className="size-[1lh] shrink-0" />
      <span className="min-w-0 truncate">{note.text}</span>
    </>
  );
  const { onOpen, dismiss } = messages;
  return (
    <>
      {onOpen === undefined ? (
        <span className={cn("flex min-w-0 items-center gap-1", PADDING, tone)}>{body}</span>
      ) : (
        <Button variant="ghost" size="line" onClick={onOpen} className={cn("min-w-0 justify-start", tone)}>
          {body}
        </Button>
      )}
      {dismiss === undefined ? null : (
        <Button
          variant="ghost"
          size="line"
          aria-label={dismiss.label}
          title={dismiss.label}
          onClick={dismiss.onDismiss}
        >
          <Icon name="dismiss" />
        </Button>
      )}
    </>
  );
}
