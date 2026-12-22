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
 * Connects a plugin page's frame to a web-core `FrameHost` (brief 8.7) while it is mounted; returns
 * the ref callback for the iframe. A new page (another viewer, another file) gets a new host.
 */
export function useFrameHost(options: FrameHostOptions) {
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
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
    let created: FrameHost | null = null;
    const connection = platform.connectFrame(frame, (data) => created?.receive(data));
    const theme = () => connection.theme(FRAME_THEME_TOKENS);
    created = new FrameHost({
      token: connection.token,
      start: { ...start, theme: theme() },
      readsFiles,
      calls: latest.current.calls,
      post: (message) => connection.post(message),
      onKey: (chord) => latest.current.onKey(chord),
      onFocusLeave: () => latest.current.onFocusLeave(),
    });
    host.current = { host: created, theme };
    return () => {
      connection.close();
      host.current = null;
    };
  }, [frame, platform, startKey, readsFiles]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the theme key says when the computed values changed.
  useEffect(() => {
    const current = host.current;
    current?.host.theme(current.theme());
  }, [options.themeKey]);

  return setFrame;
}
