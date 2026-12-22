/**
 * Clipboard commands (brief 11.4 and 11.5): Ctrl+C, Ctrl+X, Ctrl+V and clearing the clipboard.
 * They decide what is copied and where it is pasted; the calls to the core go through
 * {@link ClipboardActions}, which the app implements with the `CoreClient`. A draft's own Start
 * and Discard buttons with the jobs are `job.start` and `job.discard` (`jobs/start-job.ts`).
 */
import type { VfsPathDto } from "@fdash-app/contracts";
import type { Command } from "../commands/command-registry.ts";
import { actionItems, type FileContext } from "../commands/file-commands.ts";
import type { JobsContext } from "../jobs/job-commands.ts";
import { writableActiveFolder } from "../targets/writable-location.ts";
import {
  type ClipboardDraft,
  clipboardDrafts,
  type DraftMode,
  draftChoice,
  draftToUse,
} from "./clipboard.ts";

/** The clipboard calls the commands need; the app wires them to the core (drafts API). */
export interface ClipboardActions {
  /** Creates a new draft holding `sources`. */
  readonly createDraft: (mode: DraftMode, sources: readonly VfsPathDto[]) => void | Promise<void>;
  /** Adds `sources` to an existing draft. */
  readonly addToDraft: (draftId: string, sources: readonly VfsPathDto[]) => void | Promise<void>;
  /** Pastes a draft into `targetDir` (the draft becomes the job: a paste uses it up). */
  readonly pasteDraft: (draftId: string, targetDir: VfsPathDto) => void | Promise<void>;
  /**
   * Starts a job waiting for Start, of any kind, into `targetDir` (`job.start`, ADR-0027): a
   * clipboard draft is pasted (asking about conflicts), a plugin's job runs with its own policy.
   */
  readonly startDraft: (draftId: string, targetDir: VfsPathDto) => void | Promise<void>;
  /** Discards a job waiting for Start (a clipboard draft or a plugin's job). */
  readonly clearDraft: (draftId: string) => void | Promise<void>;
  /**
   * Asks the user "New clipboard" or "Add to existing" (`existing`), then calls `createDraft` or
   * `addToDraft`.
   */
  readonly chooseDraft: (request: {
    readonly mode: DraftMode;
    readonly sources: readonly VfsPathDto[];
    readonly existing: ClipboardDraft;
  }) => void;
}

/**
 * The user's jobs (drafts among them are the clipboard) and the job a draft card's button acts on
 * (`targetJobId`; from the keyboard none).
 */
export interface ClipboardContext extends FileContext, Pick<JobsContext, "jobs" | "targetJobId"> {
  readonly clipboard: ClipboardActions;
}

type ClipboardCommand = Command<ClipboardContext>;

function toClipboard(mode: DraftMode, id: string, titleKey: string): ClipboardCommand {
  return {
    id,
    titleKey,
    icon: mode,
    isEnabled: (context) =>
      actionItems(context).length > 0 && (mode === "copy" || writableActiveFolder(context) !== null),
    run: async (context) => {
      const sources = actionItems(context).map((item) => item.path);
      const choice = draftChoice(clipboardDrafts(context.jobs), mode);
      if (choice.kind === "choose")
        context.clipboard.chooseDraft({ mode, sources, existing: choice.existing });
      else await context.clipboard.createDraft(mode, sources);
    },
  };
}

/**
 * Pastes a draft into the folder of the active tab: the newest from the keyboard (Ctrl+V), else
 * the draft a button acts on (`targetJobId`). A draft's own "Start" is `job.start`.
 */
const PASTE_COMMAND: ClipboardCommand = {
  id: "clipboard.paste",
  titleKey: "commands.clipboard.paste",
  icon: "paste",
  isEnabled: (context) =>
    writableActiveFolder(context) !== null &&
    draftToUse(clipboardDrafts(context.jobs), "paste", context.targetJobId) !== undefined,
  run: async (context) => {
    const draft = draftToUse(clipboardDrafts(context.jobs), "paste", context.targetJobId);
    const targetDir = writableActiveFolder(context);
    if (draft !== undefined && targetDir !== null) await context.clipboard.pasteDraft(draft.jobId, targetDir);
  },
};

export const CLIPBOARD_COMMANDS: readonly ClipboardCommand[] = [
  toClipboard("copy", "clipboard.copy", "commands.clipboard.copy"),
  toClipboard("cut", "clipboard.cut", "commands.clipboard.cut"),
  PASTE_COMMAND,
  {
    id: "clipboard.clear",
    titleKey: "commands.clipboard.clear",
    icon: "discard",
    isEnabled: (context) =>
      draftToUse(clipboardDrafts(context.jobs), "clear", context.targetJobId) !== undefined,
    run: async (context) => {
      const draft = draftToUse(clipboardDrafts(context.jobs), "clear", context.targetJobId);
      if (draft !== undefined) await context.clipboard.clearDraft(draft.jobId);
    },
  },
];
