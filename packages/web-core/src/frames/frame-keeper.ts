/**
 * Which plugin pages are loaded in a window (ADR-0038): the frames of the shown tabs, and of the
 * tabs hidden behind them up to a limit. An iframe that is moved in the document loads again, so
 * frames stay in the order they were made and one frame serves one page of one tab until it goes.
 */

import type { InputMode } from "../layout/layout-policy.ts";

/** What a frame is for. */
export interface FrameKey {
  readonly tabId: string;
  /** The page in it: another page (another viewer, another file opened) needs a new frame. */
  readonly page: string;
}

export interface LiveFrame {
  /** Unique in the window; a frame made again (Retry) has a new one. */
  readonly id: number;
  readonly key: FrameKey;
  readonly visible: boolean;
  /** The turn in which it was visible last: of the hidden frames the smallest goes first. */
  readonly lastShown: number;
}

export interface KeeperState {
  /** In the order they were made, never sorted. */
  readonly frames: readonly LiveFrame[];
  /** Counts the events. */
  readonly turn: number;
  readonly nextId: number;
}

export type KeeperEvent =
  /** The tabs with a page changed: those on screen and all that are open (the shown ones too). */
  | { readonly type: "tabs"; readonly shown: readonly FrameKey[]; readonly open: readonly FrameKey[] }
  /** The page of a tab is loaded again, in a new frame. */
  | { readonly type: "retry"; readonly tabId: string };

export interface KeeperLimits {
  /** Frames kept loaded behind the shown ones. */
  readonly hidden: number;
}

/**
 * How many pages stay loaded behind the shown ones: each is a document with its file, so a phone keeps
 * one (the way back to the last viewer) and a computer a few.
 */
export const HIDDEN_FRAMES: Readonly<Record<InputMode, KeeperLimits>> = {
  fine: { hidden: 4 },
  coarse: { hidden: 1 },
};

export const NO_FRAMES: KeeperState = { frames: [], turn: 0, nextId: 1 };

export function sameFrameKey(a: FrameKey, b: FrameKey): boolean {
  return a.tabId === b.tabId && a.page === b.page;
}

export function keepFrames(state: KeeperState, event: KeeperEvent, limits: KeeperLimits): KeeperState {
  const turn = state.turn + 1;
  switch (event.type) {
    case "retry": {
      const old = state.frames.find((frame) => frame.key.tabId === event.tabId);
      if (old === undefined) return state;
      const others = state.frames.filter((frame) => frame !== old);
      return { frames: [...others, { ...old, id: state.nextId }], turn, nextId: state.nextId + 1 };
    }
    case "tabs": {
      const isIn = (keys: readonly FrameKey[], key: FrameKey) => keys.some((each) => sameFrameKey(each, key));
      const kept = state.frames
        .filter((frame) => isIn(event.open, frame.key) || isIn(event.shown, frame.key))
        .map((frame) => {
          const visible = isIn(event.shown, frame.key);
          return { ...frame, visible, lastShown: visible ? turn : frame.lastShown };
        });
      let { nextId } = state;
      const made: LiveFrame[] = [];
      for (const key of event.shown) {
        if ([...kept, ...made].some((frame) => sameFrameKey(frame.key, key))) continue;
        made.push({ id: nextId, key, visible: true, lastShown: turn });
        nextId += 1;
      }
      const hidden = kept.filter((frame) => !frame.visible).sort((a, b) => b.lastShown - a.lastShown);
      const dropped = new Set(hidden.slice(limits.hidden));
      return { frames: [...kept.filter((frame) => !dropped.has(frame)), ...made], turn, nextId };
    }
  }
}
