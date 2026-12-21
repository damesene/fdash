import { type Ref, useEffect, useEffectEvent, useRef, useState } from "react";
import { NO_BROWSER_MENU } from "./browser-menu-guard.ts";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { Input } from "./form.tsx";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { useDragScroll } from "./use-drag-scroll.ts";

export interface PathCrumb {
  readonly id: string;
  readonly label: string;
}

export interface PathBarProps {
  /** Accessible name of the breadcrumb navigation, e.g. "Left panel path". */
  readonly label: string;
  /** The first crumb is the top of the hierarchy (the roots overview): shown as `/`, named by its label. */
  readonly crumbs: readonly PathCrumb[];
  /**
   * The crumb of the folder shown, drawn strong; the crumbs after it are deeper folders of the
   * trail, drawn muted like the ones above it. Defaults to the last crumb.
   */
  readonly current?: number;
  /** The text form shown when editing. */
  readonly text: string;
  /** What copying the whole row puts on the clipboard: the text form of the trail's end. */
  readonly copyText?: string;
  readonly editLabel: string;
  readonly inputLabel: string;
  readonly onCrumb: (index: number) => void;
  /** A path typed by the user; the app parses and opens it. */
  readonly onSubmit: (text: string) => void;
  /** Changes whenever the app asks for the text field (the "edit path" command). */
  readonly editToken: number;
  /** Editing ended with Enter or Escape; the app returns focus to the list. */
  readonly onDone: () => void;
  /**
   * The star at the end that opens the folder's bookmark hotlist, named `label` ("Bookmarks").
   * Drawn filled when the folder is bookmarked, which `starredText` then also says (its
   * accessible description).
   */
  readonly bookmarks?: {
    readonly label: string;
    readonly starred: boolean;
    readonly starredText: string;
    readonly onOpen: (anchor: HTMLElement) => void;
    /** Receives the star (the hotlist opened from the keyboard is anchored there). */
    readonly ref?: Ref<HTMLButtonElement>;
  };
  /** An overflow (⋮) button at the end that opens the path's menu, named `menu.label`. */
  readonly menu?: { readonly label: string; readonly onOpen: (anchor: HTMLElement) => void };
  /**
   * The bar belongs to the active one of several panels shown side by side: it is tinted with the
   * accent (Total Commander style), which tells which panel the keyboard steers.
   */
  readonly active?: boolean;
  /**
   * A right click (or the ContextMenu key) on the bar: the app opens its own path menu at the
   * pointer instead of the browser's (owner decision 2026-12-20: Copy path lives in that menu).
   */
  readonly onContextMenu?: (point: { readonly x: number; readonly y: number }) => void;
}

const BAR =
  // The row clips what sticks out of it (the controls' 44 px hit areas), so a tap above or below
  // reaches the tab strip or the list, never a crumb through them.
  "flex min-w-0 items-center gap-1 overflow-hidden border-b border-border px-2 coarse:h-pathbar coarse:gap-(--fd-control-gap)";

function barClass(active: boolean | undefined): string {
  return cn(BAR, active === true ? "bg-pathbar-active-bg" : "bg-pathbar-bg");
}

/**
 * Breadcrumbs of the folder a tab shows, plus an editable text field (brief 11.6). Enter opens the
 * typed path, Escape returns to the breadcrumbs.
 */
export function PathBar(props: PathBarProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(props.text);
  const input = useRef<HTMLInputElement>(null);
  const crumbRow = useRef<HTMLElement>(null);
  // While the field is open there is no row to scroll; leaving it shows the current crumb again.
  const scroll = useDragScroll(crumbRow, editing ? "" : props.text);

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  // Only a new token opens the field: not mounting (the bar remounts per tab) and not the text
  // changing on navigation.
  const seenToken = useRef(props.editToken);
  const { editToken } = props;
  const openWithText = useEffectEvent(() => {
    setDraft(props.text);
    setEditing(true);
  });
  useEffect(() => {
    if (seenToken.current === editToken) return;
    seenToken.current = editToken;
    openWithText();
  }, [editToken]);

  if (editing) {
    return (
      <form
        className={barClass(props.active)}
        onSubmit={(event) => {
          event.preventDefault();
          setEditing(false);
          props.onDone();
          props.onSubmit(draft);
        }}
      >
        <Input
          ref={input}
          aria-label={props.inputLabel}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            // Escape belongs to the field here: it must not also clear the selection.
            if (event.key !== "Escape") return;
            event.preventDefault();
            setEditing(false);
            props.onDone();
          }}
          onBlur={() => setEditing(false)}
        />
      </form>
    );
  }
  const current = props.current ?? props.crumbs.length - 1;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a right click opens the app's path menu; the crumbs and buttons inside are the controls.
    <div
      className={barClass(props.active)}
      // The browser's context menu never opens over the path row (owner decision 2026-12-20).
      {...NO_BROWSER_MENU}
      onContextMenu={
        props.onContextMenu === undefined
          ? undefined
          : (event) => {
              event.preventDefault();
              props.onContextMenu?.({ x: event.clientX, y: event.clientY });
            }
      }
    >
      <nav
        ref={crumbRow}
        aria-label={props.label}
        // A path longer than the row scrolls sideways (finger, mouse drag or wheel); it never hands
        // the swipe on to the tab pager. Scrollbars stay hidden: the cut crumbs show there is more.
        className="flex min-w-0 flex-1 touch-pan-x self-stretch overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none]"
        {...scroll}
        onCopy={(event) => {
          // The crumbs read like the path (`/media/Deep`); copying all of them gives the exact text
          // form, which the path field opens, also for names that display differently (`%`, `:`).
          const selected = event.currentTarget.ownerDocument.getSelection()?.toString() ?? "";
          if (selected.trim() !== (event.currentTarget.textContent ?? "").trim()) return;
          event.preventDefault();
          event.clipboardData.setData("text/plain", props.copyText ?? props.text);
        }}
      >
        {/* The path starts at the left while it fits; when it is too long, the row is scrolled to
            its end so the deepest folders show, and it scrolls back to reveal the start. */}
        {/* On touch the list keeps room inside its scroll box for the crumbs' 44 px hit areas. */}
        <ol className="m-0 flex h-full flex-none list-none p-0 whitespace-nowrap coarse:gap-0 coarse:px-1">
          {props.crumbs.map((crumb, index) => (
            <li
              key={crumb.id}
              className={cn(
                "flex max-w-full flex-none items-center",
                // On touch the crumb after the root starts at the root's centre and lies over the
                // root's right half (owner decision 2026-12-21: the root is tapped further left).
                index === 0 && "coarse:-mr-[calc(var(--fd-hit-area)/2)]",
              )}
            >
              {/* The first crumb is the `/` of the path; every later folder is preceded by one. */}
              {index > 1 ? (
                <span aria-hidden="true" className="text-muted-fg">
                  /
                </span>
              ) : null}
              <Button
                variant="ghost"
                tabIndex={-1}
                aria-current={index === current ? "location" : undefined}
                {...(index === 0 ? { "aria-label": crumb.label } : {})}
                onClick={() => props.onCrumb(index)}
                className={cn(
                  // On touch every crumb is at least a finger wide, so a short name (or the `/`) is
                  // hit over its own area and never through its neighbour, which sits right next to it.
                  "max-w-56 min-w-0 border-0 px-0.5 coarse:min-w-(--fd-hit-area)",
                  // The root's `/` joins the first folder like the separators between later crumbs
                  // (owner decision 2026-12-21): its left padding stays, it has none on the right.
                  // On touch it ends at the middle of its finger-wide area, so it stays where it
                  // was and the next crumb, pulled over the right half, follows right after it.
                  index === 0 && "justify-end pr-0 coarse:pr-[calc(var(--fd-hit-area)/2)]",
                  // The folder shown stands out; the rest of the trail, above and below it, is muted.
                  index === current ? "font-semibold" : "text-muted-fg hover:text-fg",
                )}
              >
                <span className="block min-w-0 truncate">{index === 0 ? "/" : crumb.label}</span>
              </Button>
            </li>
          ))}
        </ol>
      </nav>
      <IconButton
        label={props.editLabel}
        variant="ghost"
        tabIndex={-1}
        onClick={() => {
          setDraft(props.text);
          setEditing(true);
        }}
      >
        <Icon name="edit" />
      </IconButton>
      {props.bookmarks === undefined ? null : (
        <IconButton
          {...(props.bookmarks.ref === undefined ? {} : { ref: props.bookmarks.ref })}
          label={props.bookmarks.label}
          variant="ghost"
          tabIndex={-1}
          aria-haspopup="menu"
          aria-description={props.bookmarks.starred ? props.bookmarks.starredText : undefined}
          onClick={(event) => props.bookmarks?.onOpen(event.currentTarget)}
        >
          <Icon name="bookmark" className={cn(props.bookmarks.starred && "fill-current text-accent")} />
        </IconButton>
      )}
      {props.menu === undefined ? null : (
        <IconButton
          label={props.menu.label}
          variant="ghost"
          tabIndex={-1}
          aria-haspopup="dialog"
          onClick={(event) => props.menu?.onOpen(event.currentTarget)}
        >
          <Icon name="more" />
        </IconButton>
      )}
    </div>
  );
}
