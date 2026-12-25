import { frameThemeFragment } from "@fdash-app/contracts";
import { type FrameRect, PluginFrame, usePortalContainer } from "@fdash-app/ui-kit";
import {
  FRAME_THEME_TOKENS,
  type FrameKey,
  type LiveFrame,
  type Platform,
  sameFrameKey,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import type { DeskState, FrameDesk } from "./frame-desk.ts";
import { useDeskState } from "./frame-desk-context.ts";
import { type FrameHostOptions, useFrameHost } from "./use-frame-host.ts";

/** The page of an open tab: what its frame loads and what answers it. */
export interface FramePage {
  readonly key: FrameKey;
  /** The tab is on screen. */
  readonly shown: boolean;
  /** The page's URL without the theme, which the layer adds. */
  readonly url: string;
  /** The accessible name of the page. */
  readonly label: string;
  readonly host: Omit<FrameHostOptions, "platform" | "onFocusLeave" | "themeKey">;
}

export interface FrameLayerProps {
  readonly desk: FrameDesk;
  readonly pages: readonly FramePage[];
  readonly platform: Pick<Platform, "connectFrame" | "themeTokens">;
  /** Changes when the app's theme changes: the pages get the new values. */
  readonly themeKey: string;
}

/**
 * The one place of the window with plugin frames (ADR-0038). It is a sibling of the layouts, so a
 * change of the layout, of a tab's panel or of the order of tabs never moves a frame.
 */
export function FrameLayer({ desk, pages, platform, themeKey }: FrameLayerProps) {
  const state = useDeskState(desk);
  const signature = JSON.stringify(pages.map(({ key, shown }) => [key, shown]));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `signature` stands for `pages`, which is rebuilt on every render.
  useLayoutEffect(() => {
    const open = pages.map((page) => page.key);
    desk.keep(
      pages.filter((page) => page.shown).map((page) => page.key),
      open,
    );
  }, [desk, signature]);
  return state.keeper.frames.map((frame) => {
    const page = pages.find((candidate) => sameFrameKey(candidate.key, frame.key));
    return page === undefined ? null : (
      <DrawnFrame
        key={frame.id}
        frame={frame}
        page={page}
        desk={desk}
        rects={state.rects}
        platform={platform}
        themeKey={themeKey}
      />
    );
  });
}

const NOWHERE: FrameRect = { x: 0, y: 0, width: 0, height: 0 };

interface DrawnFrameProps extends Omit<FrameLayerProps, "pages"> {
  readonly frame: LiveFrame;
  readonly page: FramePage;
  readonly rects: DeskState["rects"];
}

function DrawnFrame({ frame, page, desk, rects, platform, themeKey }: DrawnFrameProps) {
  const { tabId } = frame.key;
  // The theme travels in the page URL's fragment, read once: the page is styled from its first
  // paint (m6-plan item 17); later changes reach it as messages, so the URL never changes.
  const container = usePortalContainer();
  const [src] = useState(
    () => `${page.url}${frameThemeFragment(platform.themeTokens(container, FRAME_THEME_TOKENS))}`,
  );
  const { frameRef, failed, focusEntered } = useFrameHost({
    ...page.host,
    platform,
    themeKey,
    onFocusLeave: () => desk.leaveFocus(tabId),
  });
  // A frame is made when its tab is shown: its page takes the focus.
  const made = useCallback(
    (element: HTMLIFrameElement | null) => {
      frameRef(element);
      element?.focus();
    },
    [frameRef],
  );
  useEffect(() => desk.setFailed(frame, failed), [desk, frame, failed]);
  return (
    <PluginFrame
      ref={made}
      src={src}
      label={page.label}
      rect={rects.get(tabId) ?? NOWHERE}
      hidden={!frame.visible}
      onFocus={focusEntered}
    />
  );
}
