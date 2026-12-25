import {
  focusFrameHeader,
  focusIsFree,
  Icon,
  IconButton,
  type IconName,
  StatusMessage,
  ViewerFrame,
} from "@fdash-app/ui-kit";
import { commandTitle, type TabState } from "@fdash-app/web-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDropState } from "../features/drag/drop-zones.ts";
import { useFrameDesk, useFrameStatus } from "../features/frames/frame-desk-context.ts";
import { FrameSlot } from "../features/frames/frame-slot.tsx";
import { useViewersView } from "../features/viewers/viewers-context.ts";

export interface PageViewPlace {
  readonly tab: TabState;
  readonly form: "panel" | "window";
  /** Its panel is the active one. */
  readonly active: boolean;
  /** Changes whenever the page should take the focus; 0: not yet. */
  readonly focusToken: number;
  /** The focus came to it. */
  readonly onFocus?: () => void;
}

export interface PageViewProps extends PageViewPlace {
  /** The heading and the accessible name: the file, or the page's title. */
  readonly name: string;
  /** Commands with a button in the header; those that cannot run are left out. */
  readonly buttons?: readonly string[];
  /** The header's Close: its command, and its name's key. Without it the X of the tab closes it. */
  readonly close?: { readonly id: string; readonly label: string };
  /** Why there is no page to show, as its plugin is gone; `undefined` when there is one. */
  readonly missing: string | undefined;
  readonly icon: IconName;
  /** Files dragged from a list can be dropped on the page. */
  readonly takesFiles?: boolean;
}

/**
 * A tab with a plugin's page, a viewer's or one of its own: the header and the place of the page, which the
 * frame layer draws there. When the plugin is gone it says so and can still be closed.
 */
export function PageView(props: PageViewProps) {
  const { tab, form, active, focusToken, onFocus, name, close, icon, takesFiles = false } = props;
  const { buttons = [] } = props;
  const { t } = useTranslation();
  const { run, commandOn } = useViewersView();
  const { failed, retry } = useFrameStatus(tab.id);
  // Where focus goes when the page hands it back (Tab past its last control).
  const header = useRef<HTMLElement>(null);
  const desk = useFrameDesk();
  const pagePlace = useRef<HTMLDivElement>(null);
  const [leftPage, setLeftPage] = useState(false);
  const focusHeader = useCallback(() => {
    setLeftPage(true);
    if (header.current !== null) focusFrameHeader(header.current);
  }, []);
  const missing = props.missing !== undefined;

  const { zones, highlight } = useDropState();
  // A page that did not start hears of no files: they would be lost.
  const showsPage = !missing && !failed;
  useEffect(() => {
    const element = pagePlace.current;
    if (!takesFiles || !showsPage || element === null) return undefined;
    zones.page(tab.id, { element, give: (items) => desk.giveFiles(tab.id, items) });
    return () => zones.page(tab.id, null);
  }, [zones, desk, tab.id, takesFiles, showsPage]);
  const dropOver = highlight?.kind === "page" && highlight.tabId === tab.id;
  useEffect(() => {
    desk.setDropOver(tab.id, dropOver);
    return () => desk.setDropOver(tab.id, false);
  }, [desk, tab.id, dropOver]);

  const lastToken = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new token asks for the focus; `active` only counts then.
  useEffect(() => {
    const top = header.current;
    if (top === null) return;
    const asked = lastToken.current !== null && lastToken.current !== focusToken;
    lastToken.current = focusToken;
    if (focusToken === 0) return;
    if (!asked && !(active && focusIsFree(top))) return;
    // On the page's place and not only noted: a menu that closes later leaves the focus where it is now.
    const place = pagePlace.current;
    if (missing) focusFrameHeader(top);
    else if (place !== null && place === top.ownerDocument.activeElement) desk.focusPage(tab.id, place);
    else place?.focus({ preventScroll: true });
  }, [focusToken, missing]);

  return (
    <ViewerFrame
      form={form}
      active={active}
      title={name}
      {...(close === undefined
        ? {}
        : { close: { label: t(close.label), onClose: () => run(tab.id, close.id) } })}
      headerRef={header}
      {...(onFocus === undefined ? {} : { onFocus })}
      onBlur={() => setLeftPage(false)}
      {...(failed
        ? { failure: { message: t("viewers.pageFailed"), retryLabel: t("viewers.retry"), onRetry: retry } }
        : {})}
      tools={buttons.map((id) => {
        const command = commandOn(tab.id, id);
        if (command?.icon === undefined) return null;
        return (
          <IconButton
            key={id}
            label={commandTitle(t, command, id)}
            variant="ghost"
            onClick={() => run(tab.id, id)}
          >
            <Icon name={command.icon} />
          </IconButton>
        );
      })}
    >
      {props.missing !== undefined ? (
        <div className="grid content-start p-4">
          <StatusMessage tone="error" text={props.missing} detail="" />
        </div>
      ) : (
        <FrameSlot
          tabId={tab.id}
          label={name}
          enterable={!leftPage}
          onFocusLeave={focusHeader}
          placeRef={pagePlace}
        >
          <PagePlaceholder name={name} icon={icon} />
        </FrameSlot>
      )}
    </ViewerFrame>
  );
}

/** What is seen of a tab while its page is not over it: loading, or gliding by on the phone. */
export function PagePlaceholder({ name, icon }: Pick<PageViewProps, "name" | "icon">) {
  return (
    <div aria-hidden="true" className="grid justify-items-center gap-2 p-4 text-center text-muted-fg">
      <Icon name={icon} />
      <span className="wrap-anywhere">{name}</span>
    </div>
  );
}
