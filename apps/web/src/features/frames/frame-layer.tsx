import { frameThemeFragment } from "@fdash-app/contracts";
import { type FrameRect, focusIsFree, PluginFrame, usePortalContainer } from "@fdash-app/ui-kit";
import {
  FRAME_THEME_TOKENS,
  type FrameKey,
  type KeeperLimits,
  type LiveFrame,
  type PageFile,
  type Platform,
  sameFrameKey,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DeskState, FrameDesk } from "./frame-desk.ts";
import { frameElementId, useDeskState } from "./frame-desk-context.ts";
import { type FrameHostOptions, useFrameHost } from "./use-frame-host.ts";

/** The page of an open tab: what its frame loads and what answers it. */
export interface FramePage {
  readonly key: FrameKey;
  /** The tab is on screen. */
  readonly shown: boolean;
  /** Its view covers the window. */
  readonly overWindow: boolean;
  /** The page's URL without the theme, which the layer adds. */
  readonly url: string;
  /** The accessible name of the page. */
  readonly label: string;
  readonly host: Omit<FrameHostOptions, "platform" | "onFocusLeave" | "themeKey">;
  /** The page got the focus. */
  readonly onFocus: () => void;
  /** Files were dropped on the page, which was told. */
  readonly onFiles: (files: readonly PageFile[]) => void;
}

export interface FrameLayerProps {
  readonly desk: FrameDesk;
  readonly pages: readonly FramePage[];
  /** How many pages stay loaded behind the shown ones (`HIDDEN_FRAMES`). */
  readonly limits: KeeperLimits;
  readonly platform: Pick<Platform, "connectFrame" | "themeTokens">;
  /** Changes when the app's theme changes: the pages get the new values. */
  readonly themeKey: string;
}

/**
 * The one place of the window with plugin frames (ADR-0038). It is a sibling of the layouts, so a
 * change of the layout, of a tab's panel or of the order of tabs never moves a frame.
 */
export function FrameLayer({ desk, pages, limits, platform, themeKey }: FrameLayerProps) {
  const state = useDeskState(desk);
  const signature = JSON.stringify(pages.map(({ key, shown }) => [key, shown]));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `signature` stands for `pages`, which is rebuilt on every render.
  useLayoutEffect(() => {
    const open = pages.map((page) => page.key);
    desk.keep(
      pages.filter((page) => page.shown).map((page) => page.key),
      open,
      limits,
    );
  }, [desk, signature, limits]);
  return state.keeper.frames.map((frame) => {
    const page = pages.find((candidate) => sameFrameKey(candidate.key, frame.key));
    return page === undefined ? null : (
      <DrawnFrame
        key={frame.id}
        frame={frame}
        page={page}
        desk={desk}
        rects={state.rects}
        cover={state.cover}
        dropOver={state.dropOver === frame.key.tabId}
        platform={platform}
        themeKey={themeKey}
      />
    );
  });
}

const NOWHERE: FrameRect = { x: 0, y: 0, width: 0, height: 0 };

interface DrawnFrameProps extends Omit<FrameLayerProps, "pages" | "limits"> {
  readonly frame: LiveFrame;
  readonly page: FramePage;
  readonly rects: DeskState["rects"];
  readonly cover: DeskState["cover"];
  readonly dropOver: boolean;
}

function DrawnFrame({ frame, page, desk, rects, cover, dropOver, platform, themeKey }: DrawnFrameProps) {
  const { tabId } = frame.key;
  // The theme travels in the page URL's fragment, read once: the page is styled from its first
  // paint (m6-plan item 17); later changes reach it as messages, so the URL never changes.
  const container = usePortalContainer();
  const [src] = useState(
    () => `${page.url}${frameThemeFragment(platform.themeTokens(container, FRAME_THEME_TOKENS))}`,
  );
  const { frameRef, failed, started, focusEntered, filesDropped } = useFrameHost({
    ...page.host,
    platform,
    themeKey,
    onFocusLeave: () => desk.leaveFocus(tabId),
  });
  const element = useRef<HTMLIFrameElement | null>(null);
  const made = useCallback(
    (frame: HTMLIFrameElement | null) => {
      element.current = frame;
      frameRef(frame);
    },
    [frameRef],
  );
  const hidden = !frame.visible || cover === "hidden";
  const reachable = !hidden && cover !== "all";
  // A page never takes the focus by itself, only when its view asked for it (`FrameDesk.focusPage`), and
  // not before it started: until then it would swallow the keys, Escape among them.
  const enterable = reachable && started;
  useEffect(() => {
    if (!enterable) return undefined;
    const mayTake = (from: Element | null) => {
      const frame = element.current;
      return frame !== null && (frame.ownerDocument.activeElement === from || focusIsFree(frame));
    };
    return desk.onFocusPage(tabId, () => element.current?.focus(), mayTake);
  }, [desk, tabId, enterable]);
  useEffect(
    () =>
      desk.onHasUser(tabId, () => {
        const frame = element.current;
        // An open dialog or menu hides everything else, also from a page that took the focus by itself. While
        // the user is in another window, the page keeps the focus of this one. A browser may leave the focus on
        // the body when a page is tapped, so a focus that nothing has counts too, for a page in sight.
        if (frame === null || !reachable || !frame.ownerDocument.hasFocus()) return false;
        const { activeElement, body } = frame.ownerDocument;
        const inPage = activeElement === frame || activeElement === null || activeElement === body;
        return inPage && frame.closest("[inert], [aria-hidden=true]") === null;
      }),
    [desk, tabId, reachable],
  );
  const takeFiles = useRef(page.onFiles);
  takeFiles.current = page.onFiles;
  useEffect(
    () =>
      desk.onFiles(tabId, (files) => {
        filesDropped(files);
        takeFiles.current(files);
      }),
    [desk, tabId, filesDropped],
  );
  useEffect(() => desk.setFailed(frame, failed), [desk, frame, failed]);
  return (
    <PluginFrame
      ref={made}
      src={src}
      label={page.label}
      rect={rects.get(tabId) ?? NOWHERE}
      hidden={hidden}
      overWindow={page.overWindow}
      dropOver={dropOver}
      id={frameElementId(tabId)}
      {...(cover === "pointer" || cover === "all" ? { shield: cover } : {})}
      onTabOut={() => desk.leaveFocus(tabId)}
      onFocus={() => {
        desk.pageFocused(tabId);
        page.onFocus();
        focusEntered();
      }}
    />
  );
}
