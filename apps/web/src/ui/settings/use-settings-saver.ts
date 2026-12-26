import type { SettingsCategoryId, SettingsTarget, SettingValue } from "@fdash-app/web-core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  /** What it consists of, when that is several things which can also be changed one by one. */
  readonly parts?: SettingParts;
}

interface SettingParts {
  readonly ids: readonly string[];
  /** What these of them are called. */
  readonly nameOf: (ids: readonly string[]) => string;
}

/** Sends a change: of its parts only these. */
type Send = (ids: readonly string[]) => Promise<SaveResult>;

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
  /** Sends the change of a setting; the last one of each part decides what is said about it. */
  readonly run: (setting: SettingToSave, send: Send) => void;
  /** Says why a value cannot be sent. */
  readonly refuse: (setting: SettingToSave, text: string) => void;
  /** Nothing is wrong with the setting any more: it has the stored value again. */
  readonly settle: (id: string) => void;
}

/** A problem and the parts it is still about: one that was changed again since is none of them. */
interface Unsaved {
  readonly setting: SettingToSave;
  readonly ids: readonly string[];
  readonly text: string;
  readonly send?: Send;
}

/** The problems without what they say of these. */
const without = (all: readonly Unsaved[], ids: readonly string[]): readonly Unsaved[] =>
  all.flatMap((one) => {
    const left = one.ids.filter((id) => !ids.includes(id));
    return left.length === 0 ? [] : [{ ...one, ids: left }];
  });

/**
 * Saving at once (docs/progress/settings-plan.md): what runs, what the strip says, and at which setting something went
 * wrong. A change that fails after the window was closed is told as a message.
 */
export function useSettingsSaver(notify: PostMessage): SettingsSaver {
  const [running, setRunning] = useState(0);
  const [hasSaved, setHasSaved] = useState(false);
  const [problems, setProblems] = useState<readonly Unsaved[]>([]);
  const attempts = useRef(new Map<string, number>());
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  /** Counts a change of each of them, and says no more what was wrong with the one before. */
  const begin = useCallback((ids: readonly string[]) => {
    for (const id of ids) attempts.current.set(id, (attempts.current.get(id) ?? 0) + 1);
    const own = new Map(ids.map((id) => [id, attempts.current.get(id)]));
    setProblems((all) => without(all, ids));
    /** Those of them that were not changed again since. */
    return () => ids.filter((id) => attempts.current.get(id) === own.get(id));
  }, []);
  const run = useCallback(
    (setting: SettingToSave, send: Send) => {
      const ids = setting.parts?.ids ?? [setting.id];
      const leftOf = begin(ids);
      setRunning((count) => count + 1);
      void send(ids).then((result) => {
        setRunning((count) => count - 1);
        // How one ends that was changed again meanwhile does not matter any more.
        const left = leftOf();
        if (left.length === 0) return;
        if (result === null) return setHasSaved(true);
        if (!shown.current) return notify(result.text, "error");
        const problem = { setting, ids: left, text: result.text, ...(result.canRetry ? { send } : {}) };
        setProblems((all) => [...all, problem]);
      });
    },
    [notify, begin],
  );
  const refuse = useCallback(
    (setting: SettingToSave, text: string) => {
      // One sent before says nothing about what the setting has now.
      begin([setting.id]);
      setProblems((all) => [...all, { setting, ids: [setting.id], text }]);
    },
    [begin],
  );
  const told = useMemo(
    () => problems.map((one) => ({ ids: one.ids, problem: problemFrom(one, run) })),
    [problems, run],
  );
  return {
    status: running > 0 ? "saving" : told.length > 0 ? "failed" : hasSaved ? "saved" : "idle",
    problemOf: useCallback((id: string) => told.find(({ ids }) => ids.includes(id))?.problem, [told]),
    problems: told.map(({ problem }) => problem).reverse(),
    run,
    refuse,
    settle: useCallback((id: string) => setProblems((all) => without(all, [id])), []),
  };
}

/** What the window is told; trying again sends only what the problem is still about. */
function problemFrom({ setting, ids, text, send }: Unsaved, run: SettingsSaver["run"]): SaveProblem {
  const { place, value, parts } = setting;
  const left = parts === undefined ? setting : { ...setting, parts: { ...parts, ids } };
  return {
    text,
    place: parts === undefined ? place : { ...place, name: parts.nameOf(ids) },
    ...(value === undefined ? {} : { value }),
    ...(send === undefined ? {} : { retry: () => run(left, send) }),
  };
}
