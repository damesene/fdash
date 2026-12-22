import {
  FRAME_THEME_TOKENS,
  type FrameCalls,
  FrameHost,
  type FrameStart,
  type Platform,
} from "@fdash-app/web-core";
import { useEffect, useRef, useState } from "react";

export interface FrameHostOptions {
  readonly platform: Pick<Platform, "connectFrame">;
  readonly start: Omit<FrameStart, "theme">;
  readonly readsFiles: boolean;
  readonly calls: FrameCalls;
  /** A forwarded app key (`Escape`, `F3`). */
  readonly onKey: (chord: string) => void;
  /** The page handed the focus back. */
  readonly onFocusLeave: () => void;
  /** Changes when the app's theme changes: the page gets the new values. */
  readonly themeKey: string;
}

/**
 * How long after `init` the page is revealed: its handler applies the theme in the same task, so one
 * paint later it is styled.
 */
const REVEAL_AFTER_INIT_MS = 50;
/** A page that never starts the protocol (no SDK, a broken page) is shown after this anyway. */
const REVEAL_FALLBACK_MS = 1_500;

/**
 * Connects a plugin page's frame to a web-core `FrameHost` (brief 8.7) while it is mounted; returns
 * the ref callback for the iframe and whether the page may be shown. A new page (another viewer,
 * another file) gets a new host. The page stays hidden until it got its theme in `init`, so it never
 * paints unstyled first (a fallback reveals a page that never asks).
 */
export function useFrameHost(options: FrameHostOptions) {
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  const [shown, setShown] = useState(false);
  const latest = useRef(options);
  latest.current = options;
  const host = useRef<{ readonly host: FrameHost; readonly theme: () => Record<string, string> } | null>(
    null,
  );
  const { platform, start, readsFiles } = options;
  const startKey = JSON.stringify(start);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `startKey` stands for `start`, which is rebuilt on every render.
  useEffect(() => {
    if (frame === null) return;
    setShown(false);
    let reveal: ReturnType<typeof setTimeout> | undefined = setTimeout(
      () => setShown(true),
      REVEAL_FALLBACK_MS,
    );
    let created: FrameHost | null = null;
    const connection = platform.connectFrame(frame, (data) => created?.receive(data));
    const theme = () => connection.theme(FRAME_THEME_TOKENS);
    created = new FrameHost({
      token: connection.token,
      start: { ...start, theme: theme() },
      readsFiles,
      calls: latest.current.calls,
      post: (message) => {
        connection.post(message);
        if (message.type === "init") {
          clearTimeout(reveal);
          reveal = setTimeout(() => setShown(true), REVEAL_AFTER_INIT_MS);
        }
      },
      onKey: (chord) => latest.current.onKey(chord),
      onFocusLeave: () => latest.current.onFocusLeave(),
    });
    host.current = { host: created, theme };
    return () => {
      clearTimeout(reveal);
      reveal = undefined;
      connection.close();
      host.current = null;
    };
  }, [frame, platform, startKey, readsFiles]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the theme key says when the computed values changed.
  useEffect(() => {
    const current = host.current;
    current?.host.theme(current.theme());
  }, [options.themeKey]);

  return { frameRef: setFrame, shown };
}
