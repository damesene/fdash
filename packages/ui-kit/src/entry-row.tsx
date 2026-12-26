import { type ReactNode, useId } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { HIT_AREA_OF_HOST } from "./hit-area.ts";
import { Icon } from "./icons.tsx";
import { MarkedText, type TextRange } from "./marked-text.tsx";
import { HOST_PRESS_FEEDBACK } from "./press-feedback.ts";
import { Tag } from "./tag.tsx";

export interface EntryRowProps {
  /** The name of the thing, which names its region. */
  readonly label: string;
  /** The part of the name a search found. */
  readonly found?: TextRange | undefined;
  /** A short fact after the name (a version); cut before the name is. */
  readonly detail?: string | undefined;
  /** A word after that ("Built in"); never cut. */
  readonly tag?: string | undefined;
  /** What it is, on one line, cut where the room ends. */
  readonly description?: string | undefined;
  /** What to know about it now, before the description ("Updates to 1.1.0 after restart"). */
  readonly state?: { readonly text: string; readonly tone: "muted" | "waiting" | "danger" } | undefined;
  /** It is off: its name is drawn quieter. */
  readonly dimmed?: boolean;
  /** Opens it: a press on its texts or on the arrow at the end. With `expanded` it opens in place, below. */
  readonly open?:
    | { readonly label: string; readonly onOpen: () => void; readonly expanded?: boolean }
    | undefined;
  /** The controls at the end (a button, a switch). */
  readonly children?: ReactNode;
  /** Shown under the row (why something failed, what was opened). */
  readonly below?: ReactNode;
}

const STATE = { muted: "", waiting: "text-job-partial-fg", danger: "text-danger" } as const;

/**
 * One thing of a dense list (a plugin): its name, facts and one line about it, its controls, and an arrow that leads
 * to the rest. The row keeps its height whatever it says. A list item with a region named after the thing; the facts
 * describe it, so a screen reader says them with the name.
 */
export function EntryRow({ label, open, state, detail, tag, description, ...row }: EntryRowProps) {
  const id = useId();
  const facts = [
    detail === undefined ? undefined : `${id}-detail`,
    tag === undefined ? undefined : `${id}-tag`,
    state === undefined && description === undefined ? undefined : `${id}-text`,
  ].filter((part) => part !== undefined);
  const about = facts.length === 0 ? {} : { "aria-describedby": facts.join(" ") };
  const expanded = open?.expanded === undefined ? {} : { "aria-expanded": open.expanded };
  const name = (
    <span className="min-w-0 truncate">
      <MarkedText text={label} found={row.found} />
    </span>
  );
  const texts = (
    <div
      className={cn(
        "relative -ml-1.5 flex h-full min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-sm px-1.5 leading-normal fine:has-[button:hover]:bg-hover-bg",
        HOST_PRESS_FEEDBACK.host,
      )}
    >
      <span className={cn("flex min-w-0 items-center gap-1.5", row.dimmed === true && "text-muted-fg")}>
        {open === undefined ? (
          name
        ) : (
          // Its text is the name alone; a press anywhere on the texts is one on it.
          <Button
            variant="ghost"
            aria-label={open.label}
            {...about}
            {...expanded}
            className={cn(
              "h-auto min-w-0 shrink justify-start border-0 p-0 leading-normal font-normal hover:bg-transparent",
              HIT_AREA_OF_HOST,
              HOST_PRESS_FEEDBACK.control,
            )}
            onClick={open.onOpen}
          >
            {name}
          </Button>
        )}
        {detail === undefined ? null : (
          <span id={`${id}-detail`} className="min-w-0 shrink-9999 truncate text-sm text-muted-fg">
            {detail}
          </span>
        )}
        {tag === undefined ? null : (
          <span id={`${id}-tag`} className="flex shrink-0">
            <Tag text={tag} tone="neutral" />
          </span>
        )}
      </span>
      {state === undefined && description === undefined ? null : (
        <span id={`${id}-text`} className="truncate text-sm text-muted-fg">
          {state === undefined ? null : <span className={STATE[state.tone]}>{state.text}</span>}
          {state === undefined || description === undefined ? "" : " · "}
          {description}
        </span>
      )}
    </div>
  );
  return (
    <li className="border-b border-border">
      <section aria-label={label} {...about}>
        <div className="flex h-(--fd-plugin-row-height) min-w-0 items-center gap-2">
          {texts}
          {row.children}
          {open === undefined ? null : (
            // For the pointer alone: the button on the texts does the same and says what it leads to.
            <Button
              variant="ghost"
              size="icon"
              tabIndex={-1}
              aria-hidden="true"
              className="-mr-1.5 text-muted-fg"
              onClick={open.onOpen}
            >
              <Icon name="goIn" className={cn(open.expanded === true && "rotate-90")} />
            </Button>
          )}
        </div>
        {row.below}
      </section>
    </li>
  );
}
