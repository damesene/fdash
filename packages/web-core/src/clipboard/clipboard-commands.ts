/**
 * Clipboard commands (brief 11.4 and 11.5): Ctrl+C, Ctrl+X and Ctrl+V, plus Clear from the
 * clipboard bar. They decide what is copied and where it is pasted; the calls to the core go
 * through {@link ClipboardActions}, which the app implements with the `CoreClient`.
 */
import type { JobDto, VfsPathDto } from "@fdash/contracts";
import type { Command } from "../commands/command-registry.ts";
import { actionItems, type FileContext } from "../commands/file-commands.ts";
import { activeTab } from "../workspace/workspace-state.ts";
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
  /** Pastes a draft into `targetDir` (a cut draft is consumed by its first paste). */
  readonly pasteDraft: (draftId: string, targetDir: VfsPathDto) => void | Promise<void>;
  /** Discards a draft. */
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

export interface ClipboardContext extends FileContext {
  /** The user's jobs; drafts among them are the clipboard. */
  readonly jobs: readonly JobDto[];
  readonly clipboard: ClipboardActions;
  /** The draft a clipboard bar button acts on; from the keyboard none. */
  readonly targetDraftId?: string;
}

type ClipboardCommand = Command<ClipboardContext>;

function writableHere(context: ClipboardContext): VfsPathDto | null {
  const location = activeTab(context.workspace).location;
  return location !== null && context.isWritable(location) ? location : null;
}

function toClipboard(mode: DraftMode, id: string, titleKey: string): ClipboardCommand {
  return {
    id,
    titleKey,
    isEnabled: (context) =>
      actionItems(context).length > 0 && (mode === "copy" || writableHere(context) !== null),
    run: async (context) => {
      const sources = actionItems(context).map((item) => item.path);
      const choice = draftChoice(clipboardDrafts(context.jobs), mode);
      if (choice.kind === "choose")
        context.clipboard.chooseDraft({ mode, sources, existing: choice.existing });
      else await context.clipboard.createDraft(mode, sources);
    },
  };
}

export const CLIPBOARD_COMMANDS: readonly ClipboardCommand[] = [
  toClipboard("copy", "clipboard.copy", "commands.clipboard.copy"),
  toClipboard("cut", "clipboard.cut", "commands.clipboard.cut"),
  {
    id: "clipboard.paste",
    titleKey: "commands.clipboard.paste",
    isEnabled: (context) =>
      writableHere(context) !== null &&
      draftToUse(clipboardDrafts(context.jobs), "paste", context.targetDraftId) !== undefined,
    run: async (context) => {
      const draft = draftToUse(clipboardDrafts(context.jobs), "paste", context.targetDraftId);
      const targetDir = writableHere(context);
      if (draft !== undefined && targetDir !== null)
        await context.clipboard.pasteDraft(draft.jobId, targetDir);
    },
  },
  {
    id: "clipboard.clear",
    titleKey: "commands.clipboard.clear",
    isEnabled: (context) =>
      draftToUse(clipboardDrafts(context.jobs), "clear", context.targetDraftId) !== undefined,
    run: async (context) => {
      const draft = draftToUse(clipboardDrafts(context.jobs), "clear", context.targetDraftId);
      if (draft !== undefined) await context.clipboard.clearDraft(draft.jobId);
    },
  },
];
