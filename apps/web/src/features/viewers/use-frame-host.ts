import {
  FRAME_THEME_TOKENS,
  type FrameCalls,
  FrameHost,
  type FrameStart,
  type Platform,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useRef, useState } from "react";

export interface FrameHostOptions {
  readonly platform: Pick<Platform, "connectFrame">;
  readonly start: Omit<FrameStart, "theme">;
  readonly readsFiles: boolean;
  /**
   * The plugin uses `frame.renditions`: a viewer's host asks for the shown file's rendition at the
   * frame's size while the page loads (ADR-0034, viewer use).
   */
  readonly renditions?: boolean;
  /** The plugin uses `frame.settings`: the host reads its settings while the page loads. */
  readonly settings?: boolean;
  readonly calls: FrameCalls;
  /** A forwarded app key (`Escape`, `F3`). */
  readonly onKey: (chord: string) => void;
  /** The page handed the focus back. */
  readonly onFocusLeave: () => void;
  /** Changes when the app's theme changes: the page gets the new values. */
  readonly themeKey: string;
}

/**
 * How long a page may take to start the protocol (say `ready`) after its frame was made: its
 * files did not load (the server restarted, the connection dropped) when it stays silent longer,
 * and the viewer offers Retry instead of a page waiting forever (m6-plan item 16). Generous, since
 * a large page (pdf.js) on a slow phone network takes seconds; a page that starts later is
 * answered all the same and the failure goes away.
 */
export const PAGE_START_LIMIT_MS = 15_000;

/**
 * Connects a plugin page's frame to a web-core `FrameHost` (brief 8.7) while it is mounted; returns
 * the ref callback for the iframe and whether the page failed to start (Retry loads it again in a
 * new frame element, which gets a new host). A new page (another viewer, another file) gets a new
 * host too. The page is shown at once: its theme comes in its URL and the SDK's
 * head script applies it before the first paint (m6-plan item 17).
 */
export function useFrameHost(options: FrameHostOptions) {
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(options);
  latest.current = options;
  const host = useRef<{ readonly host: FrameHost; readonly theme: () => Record<string, string> } | null>(
    null,
  );
  const { platform, start, readsFiles, renditions = false, settings = false } = options;
  const startKey = JSON.stringify(start);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `startKey` stands for `start`, which is rebuilt on every render.
  useEffect(() => {
    if (frame === null) return;
    setFailed(false);
    const silent = setTimeout(() => setFailed(true), PAGE_START_LIMIT_MS);
    let created: FrameHost | null = null;
    const connection = platform.connectFrame(frame, (data) => created?.receive(data));
    const theme = () => connection.theme(FRAME_THEME_TOKENS);
    const size = renditions ? connection.frameSize() : undefined;
    const known = size !== undefined && size.width > 0 && size.height > 0;
    created = new FrameHost({
      token: connection.token,
      start: { ...start, theme: theme() },
      readsFiles,
      ...(known ? { renditionFrame: size } : {}),
      prefetchSettings: settings,
      calls: latest.current.calls,
      post: (message) => {
        connection.post(message);
        if (message.type === "init") {
          clearTimeout(silent);
          setFailed(false);
        }
      },
      onKey: (chord) => latest.current.onKey(chord),
      onFocusLeave: () => latest.current.onFocusLeave(),
    });
    host.current = { host: created, theme };
    return () => {
      clearTimeout(silent);
      connection.close();
      host.current = null;
    };
  }, [frame, platform, startKey, readsFiles, renditions, settings]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the theme key says when the computed values changed.
  useEffect(() => {
    const current = host.current;
    current?.host.theme(current.theme());
  }, [options.themeKey]);

  /** Tells the page it has the focus now (the frame element got it, m6-accessibility item 14). */
  const focusEntered = useCallback(() => host.current?.host.focusEntered(), []);
  return { frameRef: setFrame, failed, focusEntered };
}
