import type { SettingsCategoryId, SettingsTarget, SettingValue } from "@fdash-app/web-core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PostMessage } from "../../features/shell/use-status-messages.ts";

/** Where a setting is in the window, and what it is called there. */
interface SettingPlace {
  readonly category: SettingsCategoryId;
  readonly plugin?: string;
  /** The values it belongs to; absent for one that is the same in all of them (a plugin's key). */
  readonly target?: SettingsTarget;
  readonly name: string;
  /** Whether a problem is told at the setting itself; else the strip tells it. */
  readonly hasRow: boolean;
}

/** What is saved. */
export interface SettingToSave {
  readonly id: string;
  readonly place: SettingPlace;
  /** What was chosen or typed, kept while it is not saved. */
  readonly value?: SettingValue;
  /** The other changes this one leaves without a meaning, by their ids. */
  readonly replaces?: (id: string) => boolean;
}

/** Why a change is not saved; `retry` when sending it again can help. */
export interface SaveProblem {
  readonly text: string;
  readonly place: SettingPlace;
  readonly value?: SettingValue;
  readonly retry?: () => void;
}

/** What a save ends with: `null`, or the reason and whether to offer it again. */
export type SaveResult = { readonly text: string; readonly canRetry: boolean } | null;

export interface SettingsSaver {
  /** "saved" only when nothing is left unsaved. */
  readonly status: "idle" | "saving" | "saved" | "failed";
  /** Why the last change of this setting is not saved. */
  readonly problemOf: (id: string) => SaveProblem | undefined;
  /** Every change that is not saved, the last one first. */
  readonly problems: readonly SaveProblem[];
  /** Sends the change of a setting; its last one decides what is said about it. */
  readonly run: (setting: SettingToSave, send: () => Promise<SaveResult>) => void;
  /** Says why a value cannot be sent. */
  readonly refuse: (setting: SettingToSave, text: string) => void;
  /** Nothing is wrong with the setting any more: it has the stored value again. */
  readonly settle: (id: string) => void;
}

type Problems = Readonly<Record<string, SaveProblem>>;

/**
 * Saving at once (docs/progress/settings-plan.md): what runs, what the strip says, and at which setting something went
 * wrong. A change that fails after the window was closed is told as a message.
 */
export function useSettingsSaver(notify: PostMessage): SettingsSaver {
  const [running, setRunning] = useState(0);
  const [hasSaved, setHasSaved] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const attempts = useRef(new Map<string, number>());
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const clear = useCallback(
    (isOver: (id: string) => boolean) =>
      setProblems((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !isOver(id)))),
    [],
  );
  const say = useCallback(
    (id: string, problem: SaveProblem) =>
      setProblems(({ [id]: _, ...others }) => ({ ...others, [id]: problem })),
    [],
  );
  const run = useCallback(
    (setting: SettingToSave, send: () => Promise<SaveResult>) => {
      const { id, place, value, replaces } = setting;
      const isOver = (other: string) => other === id || replaces?.(other) === true;
      const attempt = (attempts.current.get(id) ?? 0) + 1;
      attempts.current.set(id, attempt);
      // How a replaced one ends that is still on its way does not matter any more.
      for (const [other, count] of attempts.current) {
        if (other !== id && isOver(other)) attempts.current.set(other, count + 1);
      }
      clear(isOver);
      setRunning((count) => count + 1);
      void send().then((result) => {
        setRunning((count) => count - 1);
        if (result !== null && !shown.current) return notify(result.text, "error");
        if (attempts.current.get(id) !== attempt) return;
        if (result === null) return setHasSaved(true);
        say(id, {
          ...{ text: result.text, place },
          ...(value === undefined ? {} : { value }),
          ...(result.canRetry ? { retry: () => run(setting, send) } : {}),
        });
      });
    },
    [notify, say, clear],
  );
  const refuse = useCallback(
    ({ id, place, value }: SettingToSave, text: string) => {
      // One sent before says nothing about what the setting has now.
      attempts.current.set(id, (attempts.current.get(id) ?? 0) + 1);
      say(id, { text, place, ...(value === undefined ? {} : { value }) });
    },
    [say],
  );
  const all = Object.values(problems).reverse();
  return {
    status: running > 0 ? "saving" : all.length > 0 ? "failed" : hasSaved ? "saved" : "idle",
    problemOf: useCallback((id: string) => problems[id], [problems]),
    problems: all,
    run,
    refuse,
    settle: useCallback((id: string) => clear((other) => other === id), [clear]),
  };
}
