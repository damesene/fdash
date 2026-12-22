import {
  dismissStatusMessage,
  nextStatusMessageChange,
  type PostedMessage,
  postStatusMessage,
  type StandingMessage,
  type StatusLineMessage,
  type StatusMessageAction,
  type StatusMessageKind,
  statusLineMessage,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Posts a message to the status line: an info by default, an error when something failed; with
 * `action`, a button on it that runs a command (Undo).
 */
export type PostMessage = (text: string, kind?: StatusMessageKind, action?: StatusMessageAction) => void;

/** The status line's message and how to post or dismiss one (`useStatusMessages`). */
export type StatusMessages = ReturnType<typeof useStatusMessages>;

/**
 * The status line's message (web-core `statusLineMessage`): the posted one while it lasts (an
 * info `STATUS_INFO_MS`, one with an action `STATUS_ACTION_MS`, an error until dismissed), else
 * the first standing one. This hook only supplies the clock (`now`, injected: `Platform.now`) and renders again when an info goes.
 */
export function useStatusMessages(now: () => number) {
  const [posted, setPosted] = useState<PostedMessage | null>(null);
  const [time, setTime] = useState(now);
  const clock = useRef(now);
  clock.current = now;

  const post: PostMessage = useCallback((text, kind = "info", action) => {
    const at = clock.current();
    setPosted((current) => postStatusMessage(current, kind, text, at, action));
    setTime(at);
  }, []);

  const wait = nextStatusMessageChange(posted, time);
  useEffect(() => {
    if (wait === undefined) return;
    const timer = setTimeout(() => setTime(clock.current()), Math.max(0, wait));
    return () => clearTimeout(timer);
  }, [wait]);

  const id = posted?.id;
  const dismiss = useCallback(() => {
    if (id !== undefined) setPosted((current) => dismissStatusMessage(current, id));
  }, [id]);

  return {
    post,
    dismiss,
    /** The message shown with these standing ones under it. */
    message: (standing: readonly StandingMessage[]): StatusLineMessage | null =>
      statusLineMessage(posted, standing, time),
  };
}
