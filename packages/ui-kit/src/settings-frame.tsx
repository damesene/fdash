import * as RadixDialog from "@radix-ui/react-dialog";
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { cn } from "./cn.ts";
import { useFocusReturn } from "./focus-return.ts";
import { FOCUS_RING } from "./focus-ring.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { useKeptScroll, useScrollPlace } from "./kept-scroll.ts";
import { SegmentedChoice, type SegmentedChoiceProps } from "./segmented-choice.tsx";
import { type SettingsFrameItem, SettingsNav } from "./settings-nav.tsx";
import { SettingsSearch, type SettingsSearchProps } from "./settings-search.tsx";
import { useInputDensity, usePortalContainer } from "./ui-root.tsx";

export type { SettingsFrameItem } from "./settings-nav.tsx";

/** Below this width of its own the frame shows the list and the page one after the other, not side by side. */
const TWO_COLUMNS_PX = 600;
/** The list of categories among what was scrolled; no page has this id. */
const LIST = " list";

export interface SettingsFramePage {
  /** What the page is; another id starts at the top, a page come back to where it was left. */
  readonly id: string;
  /** The page's visible heading. */
  readonly title: string;
  /** One line under the heading. */
  readonly subtitle?: ReactNode;
  /** The way back to the page this one was opened from (a plugin's page to the list of plugins). */
  readonly back?: { readonly label: string; readonly onBack: () => void } | undefined;
  /** Beside the heading: a button or a switch of the page. */
  readonly end?: ReactNode;
  /** Whose values the page shows ("Everywhere", "Phone"): beside the heading, or below it over the whole width. */
  readonly scope?: Omit<SegmentedChoiceProps, "fill"> | undefined;
  readonly content: ReactNode;
}

export interface SettingsFrameProps {
  /** The name of the window; its visible heading while it shows the list alone. */
  readonly title: string;
  /** Escape, a click beside the window, or its X: the owner closes it by unmounting it. */
  readonly onClose: () => void;
  readonly closeLabel: string;
  readonly search: Omit<SettingsSearchProps, "ref" | "onDown">;
  /** The accessible name of the list of categories. */
  readonly navLabel: string;
  readonly items: readonly SettingsFrameItem[];
  /** The id of the category whose page is shown. */
  readonly current: string;
  readonly onSelect: (id: string) => void;
  /** Where there is room for one column only: whether it shows the page, or the list. */
  readonly pageOpen: boolean;
  /** Goes from the page back to the list, where there is one column only. */
  readonly list: { readonly label: string; readonly onShow: () => void };
  readonly page: SettingsFramePage;
  /** What the strip at the bottom says ("Saved"), read out politely. */
  readonly status: ReactNode;
  /** In the strip in place of `status`: something that waits for the user (a restart). */
  readonly notice?: ReactNode;
}

/**
 * The window of the settings (docs/progress/settings-plan.md): at the left the search and the categories, at the right
 * a page, below a strip that only a long problem makes higher. Its size comes from the screen, never from what it shows; only the list and
 * the page scroll. When it is narrow the list comes first and a page takes its place; which of the two it is the
 * frame decides from its own width. Back goes one step: from a page back to where it was opened from, then to the
 * list, then out. Escape clears the search first.
 */
export function SettingsFrame(props: SettingsFrameProps) {
  const { page, search, list, pageOpen } = props;
  const container = usePortalContainer();
  const input = useInputDensity();
  const focus = useFocusReturn();
  const [element, setElement] = useState<HTMLElement | null>(null);
  const narrow = useNarrow(element);
  const searchField = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const nav = useRef<HTMLElement>(null);
  const searching = search.value !== "";
  // One column shows the page, the list, or what the search found below its field.
  const showsPage = !narrow || pageOpen || searching;
  const showsList = !narrow || (!pageOpen && !searching);
  const showsSearch = !narrow || !pageOpen || searching;
  const wantsSearch = useRef(false);
  // A way back leads to where a page or the list was left, a way forward to the top.
  const kept = useKeptScroll();
  const pageBody = useRef<HTMLDivElement>(null);
  const { forget } = kept;
  const isDetail = page.back !== undefined;
  useLayoutEffect(() => {
    if (isDetail) forget(page.id);
  }, [isDetail, page.id, forget]);
  useScrollPlace(pageBody, showsPage ? page.id : null, kept.of);
  useScrollPlace(nav, showsList ? LIST : null, kept.of);
  const select = (id: string) => {
    forget(id);
    props.onSelect(id);
  };

  // In one column the page and the list take each other's place, so the focus goes along.
  const onPage = narrow && pageOpen && !searching;
  const was = useRef(onPage);
  useLayoutEffect(() => {
    if (was.current === onPage) return;
    was.current = onPage;
    if (wantsSearch.current) {
      wantsSearch.current = false;
      searchField.current?.focus();
    } else if (onPage) heading.current?.focus();
    else if (narrow && !searching) focusCurrent(nav.current);
  }, [onPage, narrow, searching]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // React passes keys of a dialog opened over this one up through its portal.
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (
      event.key.toLowerCase() !== "f" ||
      !(event.ctrlKey || event.metaKey) ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    if (searchField.current === null) {
      wantsSearch.current = true;
      list.onShow();
      return;
    }
    searchField.current.focus();
    searchField.current.select();
  };

  const close = (
    <RadixDialog.Close asChild>
      <IconButton label={props.closeLabel} variant="ghost">
        <Icon name="dismiss" />
      </IconButton>
    </RadixDialog.Close>
  );
  const back = page.back ?? (narrow ? { label: list.label, onBack: list.onShow } : undefined);

  return (
    <RadixDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <RadixDialog.Portal container={container}>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-backdrop" />
        <RadixDialog.Content
          ref={setElement}
          aria-describedby={undefined}
          {...focus}
          onKeyDown={onKeyDown}
          onEscapeKeyDown={(event) => {
            if (!searching) return;
            event.preventDefault();
            search.onChange("");
            searchField.current?.focus();
          }}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 h-(--fd-settings-height) w-(--fd-settings-width) -translate-x-1/2 -translate-y-1/2",
            "overflow-hidden bg-surface text-fg outline-none [--fd-control-height:var(--fd-settings-control-height)]",
            "fine:rounded-lg fine:border fine:border-border",
            narrow ? "flex flex-col" : "grid grid-cols-[var(--fd-settings-nav-width)_minmax(0,1fr)]",
          )}
        >
          <BackStep onBack={props.onClose} />
          {onPage ? <BackStep onBack={list.onShow} /> : null}
          {page.back === undefined ? null : <BackStep key={page.id} onBack={page.back.onBack} />}
          {searching ? <BackStep onBack={() => search.onChange("")} /> : null}
          {showsSearch ? (
            <div
              className={cn(
                "flex min-h-0 flex-col",
                narrow ? showsList && "flex-1" : "gap-3 border-r border-border bg-pathbar-bg p-3",
              )}
            >
              {narrow ? (
                <div className="flex h-(--fd-settings-header-height) shrink-0 items-center gap-1 border-b border-border pr-1.5 pl-4">
                  <RadixDialog.Title className="m-0 flex-1 text-lg font-semibold">
                    {props.title}
                  </RadixDialog.Title>
                  {close}
                </div>
              ) : (
                <RadixDialog.Title className="sr-only">{props.title}</RadixDialog.Title>
              )}
              <div className={cn("shrink-0", narrow && "px-4 pt-3 pb-1")}>
                <SettingsSearch
                  {...search}
                  ref={searchField}
                  autoFocus={input === "fine"}
                  onDown={() => focusCurrent(nav.current)}
                />
              </div>
              {showsList ? (
                <SettingsNav
                  ref={nav}
                  label={props.navLabel}
                  items={props.items}
                  current={narrow ? undefined : props.current}
                  start={props.current}
                  detailed={narrow}
                  searching={searching}
                  onSelect={select}
                  onScroll={kept.onScroll(LIST)}
                />
              ) : null}
            </div>
          ) : (
            <RadixDialog.Title className="sr-only">{props.title}</RadixDialog.Title>
          )}
          <div className={cn("flex min-h-0 min-w-0 flex-col", narrow ? showsPage && "flex-1" : "h-full")}>
            {showsPage ? (
              <>
                <div className={cn("shrink-0", !narrow && "border-b border-border")}>
                  <div
                    className={cn(
                      "flex items-center gap-2",
                      narrow ? "pr-1.5 pl-4" : "pr-3 pl-5",
                      narrow && searching
                        ? "sr-only"
                        : "h-(--fd-settings-header-height) coarse:border-b coarse:border-border",
                    )}
                  >
                    {back === undefined || (narrow && searching) ? null : (
                      <IconButton label={back.label} variant="ghost" className="-ml-2" onClick={back.onBack}>
                        <Icon name="goBack" />
                      </IconButton>
                    )}
                    <h2
                      ref={heading}
                      tabIndex={-1}
                      {...(input === "coarse" ? { "data-autofocus": true } : {})}
                      className={cn(
                        "m-0 min-w-0 flex-1 truncate rounded-sm text-lg font-semibold",
                        FOCUS_RING,
                      )}
                    >
                      {page.title}
                    </h2>
                    {narrow && searching ? null : (
                      <>
                        {page.end}
                        {narrow || page.scope === undefined ? null : <SegmentedChoice {...page.scope} />}
                        {close}
                      </>
                    )}
                  </div>
                  {narrow && page.scope !== undefined ? (
                    <div className="px-4 pt-2">
                      <SegmentedChoice {...page.scope} fill />
                    </div>
                  ) : null}
                  {page.subtitle === undefined ? null : (
                    <div
                      className={cn(
                        "text-sm text-muted-fg",
                        narrow ? "px-4 pt-2 pb-1" : "truncate px-5 pb-2",
                      )}
                    >
                      {page.subtitle}
                    </div>
                  )}
                </div>
                <div
                  key={page.id}
                  ref={pageBody}
                  onScroll={kept.onScroll(page.id)}
                  className={cn("min-h-0 flex-1 overflow-auto pb-4", narrow ? "px-4" : "px-5")}
                >
                  {page.content}
                </div>
              </>
            ) : null}
            <div
              data-testid="settings-strip"
              className={cn(
                "box-content flex min-h-(--fd-settings-strip-height) shrink-0 items-center gap-2 border-t border-border pb-(--fd-safe-bottom) text-sm",
                narrow ? "px-4" : "px-5",
              )}
            >
              <div
                role="status"
                data-testid="settings-status"
                className={cn("min-w-0 truncate text-muted-fg", props.notice && "sr-only")}
              >
                {props.status}
              </div>
              {props.notice}
            </div>
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** One step of the environment's Back while it is mounted. */
function BackStep({ onBack }: { readonly onBack: () => void }) {
  useBackEntry(onBack);
  return null;
}

function focusCurrent(nav: HTMLElement | null): void {
  nav?.querySelector<HTMLElement>("button[tabindex='0']")?.focus();
}

/** Whether the element has room for one column only; an element that is not laid out has room. */
function useNarrow(element: HTMLElement | null): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    if (element !== null) setNarrow(isNarrow(element));
  }, [element]);
  useEffect(() => {
    if (element === null || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => setNarrow(isNarrow(element)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return narrow;
}

function isNarrow(element: HTMLElement): boolean {
  return element.offsetWidth > 0 && element.offsetWidth < TWO_COLUMNS_PX;
}
