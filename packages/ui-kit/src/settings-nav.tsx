import { type KeyboardEvent, type Ref, useState } from "react";
import { AttentionDot } from "./attention-dot.tsx";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { Icon, type IconName } from "./icons.tsx";

/** One category in the list of the settings. */
export interface SettingsFrameItem {
  readonly id: string;
  readonly label: string;
  /** What it holds, in a few words; shown where the list has the whole width. */
  readonly hint?: string | undefined;
  readonly icon: IconName;
  /** A line stands before it. */
  readonly separated?: boolean;
  /** How much the search found in it, with the words that say so. */
  readonly found?: { readonly count: number; readonly label: string } | undefined;
  /** What waits for the user there: a dot, and this text as the description. */
  readonly attention?: string | undefined;
}

export interface SettingsNavProps {
  readonly label: string;
  readonly items: readonly SettingsFrameItem[];
  /** The category whose page is beside the list; absent when the list stands alone. */
  readonly current?: string | undefined;
  /** The category the walk starts at while the list stands alone: the one shown last. */
  readonly start: string;
  /** With the hints and an arrow in each entry. */
  readonly detailed: boolean;
  /** A search runs: categories without a result are dimmed and none is marked as the current one. */
  readonly searching: boolean;
  readonly onSelect: (id: string) => void;
  readonly ref?: Ref<HTMLElement>;
}

/**
 * The categories of the settings: one tab stop, up and down, Home and End walk through them. Beside a page the walk
 * shows the category at once; alone the list waits for a press.
 */
export function SettingsNav({ ref, items, current, detailed, searching, ...props }: SettingsNavProps) {
  const [visited, setVisited] = useState(props.start);
  const stop = current ?? visited;
  const walk = (event: KeyboardEvent<HTMLElement>) => {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: buttons.length - 1 }[event.key];
    const [button, item] = to === undefined ? [] : [buttons[to], items[to]];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    if (button === undefined || item === undefined) return;
    button.focus();
    setVisited(item.id);
    if (current !== undefined && !searching) props.onSelect(item.id);
  };
  return (
    <nav
      ref={ref}
      aria-label={props.label}
      className={cn("min-h-0 flex-1 overflow-auto", detailed ? "px-2 py-1" : "-m-1 p-1")}
      onKeyDown={walk}
    >
      <ul className="m-0 grid list-none gap-0.5 p-0">
        {items.map((item) => {
          const shown = item.id === current && !searching;
          const { found, attention } = item;
          const about = [detailed ? item.hint : undefined, searching ? found?.label : attention]
            .filter((part) => part !== undefined)
            .join(". ");
          return (
            <li key={item.id} className={cn(item.separated === true && "mt-2 border-t border-border pt-2")}>
              <Button
                variant="ghost"
                aria-current={shown ? "page" : undefined}
                tabIndex={item.id === stop ? 0 : -1}
                aria-label={item.label}
                {...(about === "" ? {} : { "aria-description": about })}
                className={cn(
                  "h-(--fd-settings-nav-item-height) w-full justify-start gap-2.5 rounded-md text-left",
                  shown && "bg-selected-bg font-semibold hover:bg-selected-bg",
                  searching && found === undefined && "text-muted-fg",
                )}
                onClick={() => {
                  setVisited(item.id);
                  props.onSelect(item.id);
                }}
              >
                <Icon
                  name={item.icon}
                  className={cn("size-(--fd-icon-size) shrink-0", shown ? "text-fg" : "text-muted-fg")}
                />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate">{item.label}</span>
                  {detailed && item.hint !== undefined ? (
                    <span className="truncate text-sm font-normal text-muted-fg">{item.hint}</span>
                  ) : null}
                </span>
                {searching ? (
                  found === undefined ? null : (
                    <span
                      aria-hidden="true"
                      className="rounded-full bg-hover-bg px-2 text-sm font-normal text-fg"
                    >
                      {found.count}
                    </span>
                  )
                ) : attention === undefined ? null : (
                  <AttentionDot />
                )}
                {detailed ? (
                  <Icon name="goIn" className="size-(--fd-icon-size) shrink-0 text-muted-fg" />
                ) : null}
              </Button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
