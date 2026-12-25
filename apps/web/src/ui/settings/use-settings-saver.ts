import { useCallback, useEffect, useRef, useState } from "react";
import type { PostMessage } from "../../features/shell/use-status-messages.ts";

/** Why a change is not saved; `retry` when sending it again can help. */
export interface SaveProblem {
  readonly text: string;
  readonly retry?: () => void;
}

/** What a save ends with: `null`, or the reason and whether to offer it again. */
export type SaveResult = { readonly text: string; readonly canRetry: boolean } | null;

export interface SettingsSaver {
  readonly status: "idle" | "saving" | "saved" | "failed";
  /** Why the last change of this setting is not saved. */
  readonly problemOf: (id: string) => SaveProblem | undefined;
  /** Sends the change of a setting; its last one decides what is said about it. */
  readonly run: (id: string, send: () => Promise<SaveResult>) => void;
  /** Says why a value cannot be sent, or with `null` that nothing is wrong any more. */
  readonly refuse: (id: string, text: string | null) => void;
}

/**
 * Saving at once (docs/progress/settings-plan.md): what runs, what the strip says, and at which setting something went
 * wrong. A change that fails after the window was closed is told as a message.
 */
export function useSettingsSaver(notify: PostMessage): SettingsSaver {
  const [running, setRunning] = useState(0);
  const [ended, setEnded] = useState<"idle" | "saved" | "failed">("idle");
  const [problems, setProblems] = useState<Readonly<Record<string, SaveProblem | undefined>>>({});
  const attempts = useRef(new Map<string, number>());
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const say = useCallback(
    (id: string, problem: SaveProblem | undefined) => setProblems((all) => ({ ...all, [id]: problem })),
    [],
  );
  const run = useCallback(
    (id: string, send: () => Promise<SaveResult>) => {
      const attempt = (attempts.current.get(id) ?? 0) + 1;
      attempts.current.set(id, attempt);
      say(id, undefined);
      setRunning((count) => count + 1);
      void send().then((result) => {
        setRunning((count) => count - 1);
        if (result !== null && !shown.current) return notify(result.text, "error");
        if (attempts.current.get(id) !== attempt) return;
        setEnded(result === null ? "saved" : "failed");
        if (result === null) return;
        say(id, { text: result.text, ...(result.canRetry ? { retry: () => run(id, send) } : {}) });
      });
    },
    [notify, say],
  );
  const refuse = useCallback(
    (id: string, text: string | null) => {
      say(id, text === null ? undefined : { text });
      if (text !== null) setEnded("failed");
    },
    [say],
  );
  return {
    status: running > 0 ? "saving" : ended,
    problemOf: useCallback((id: string) => problems[id], [problems]),
    run,
    refuse,
  };
}
