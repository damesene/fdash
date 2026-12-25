import type { FrameJob } from "@fdash-app/contracts";
import {
  FRAME_THEME_TOKENS,
  type FrameCalls,
  type FrameContext,
  FrameHost,
  type FrameStart,
  type PageFile,
  type Platform,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useRef, useState } from "react";

export interface FrameHostOptions {
  readonly platform: Pick<Platform, "connectFrame">;
  /** What the page starts with; read once, when its frame is made. */
  readonly start: Omit<FrameStart, "theme" | "locale" | "appKeys">;
  /** What may change while the page is open: it is told then (`context.changed`), never loaded again. */
  readonly context: FrameContext;
  readonly readsFiles: boolean;
  /**
   * The plugin uses `frame.renditions`: a viewer's host asks for the shown file's rendition at the
   * frame's size while the page loads (ADR-0034, viewer use).
   */
  readonly renditions?: boolean;
  /** The plugin uses `frame.settings`: the host reads its settings while the page loads. */
  readonly settings?: boolean;
  /** Its plugin's jobs, for a page of a plugin that uses `frame.tasks`; absent for any other. */
  readonly jobs?: readonly FrameJob[];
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
 * the ref callback for the iframe, whether the page started (it hears keys now) and whether it failed to
 * (Retry loads it again in a new frame element, which gets a new host). One frame element keeps its host, as a page serves one
 * host only. The page is shown at once: its theme comes in its URL and the SDK's
 * head script applies it before the first paint (m6-plan item 17).
 */
export function useFrameHost(options: FrameHostOptions) {
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [started, setStarted] = useState(false);
  const latest = useRef(options);
  latest.current = options;
  const host = useRef<{ readonly host: FrameHost; readonly theme: () => Record<string, string> } | null>(
    null,
  );
  const { platform } = options;
  const contextKey = JSON.stringify(options.context);
  /** The context the page has or will start with. */
  const told = useRef(contextKey);

  useEffect(() => {
    if (frame === null) return;
    setFailed(false);
    setStarted(false);
    const silent = setTimeout(() => setFailed(true), PAGE_START_LIMIT_MS);
    const { start, context, readsFiles, renditions = false, settings = false, calls } = latest.current;
    let created: FrameHost | null = null;
    const connection = platform.connectFrame(frame, (data) => created?.receive(data));
    const theme = () => connection.theme(FRAME_THEME_TOKENS);
    const size = renditions ? connection.frameSize() : undefined;
    const known = size !== undefined && size.width > 0 && size.height > 0;
    created = new FrameHost({
      token: connection.token,
      start: { ...start, locale: context.locale, appKeys: context.appKeys, theme: theme() },
      readsFiles,
      ...(known ? { renditionFrame: size } : {}),
      usesSettings: settings,
      runsTasks: latest.current.jobs !== undefined,
      calls,
      post: (message) => {
        connection.post(message);
        if (message.type === "init") {
          clearTimeout(silent);
          setFailed(false);
          setStarted(true);
        }
      },
      onKey: (chord) => latest.current.onKey(chord),
      onFocusLeave: () => latest.current.onFocusLeave(),
    });
    created.jobsChanged(latest.current.jobs ?? []);
    host.current = { host: created, theme };
    told.current = JSON.stringify(context);
    return () => {
      clearTimeout(silent);
      created?.close();
      connection.close();
      host.current = null;
    };
  }, [frame, platform]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the theme key says when the computed values changed.
  useEffect(() => {
    const current = host.current;
    current?.host.theme(current.theme());
  }, [options.themeKey]);

  useEffect(() => {
    if (told.current === contextKey) return;
    told.current = contextKey;
    host.current?.host.contextChanged(latest.current.context);
  }, [contextKey]);

  useEffect(() => host.current?.host.jobsChanged(options.jobs ?? []), [options.jobs]);

  /** Tells the page it has the focus now (the frame element got it, m6-accessibility item 14). */
  const focusEntered = useCallback(() => host.current?.host.focusEntered(), []);
  const filesDropped = useCallback(
    (files: readonly PageFile[]) => host.current?.host.filesDropped(files),
    [],
  );
  return { frameRef: setFrame, failed, started, focusEntered, filesDropped };
}
