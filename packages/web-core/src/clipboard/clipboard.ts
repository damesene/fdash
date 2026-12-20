/**
 * The clipboard (brief 11.5, MiXplorer style): Copy and Cut create a draft job on the server, so a
 * clipboard survives reloads and shows on every device. The clipboard bar lists the drafts; this
 * module reads them from the user's job list (kept current by events) and decides what the bar and
 * the commands offer.
 */
import type { JobDto, VfsPathDto } from "@fdash/contracts";

export type DraftMode = "copy" | "cut";

/** A pending clipboard: a draft job and what it holds. */
export interface ClipboardDraft {
  readonly jobId: string;
  readonly mode: DraftMode;
  readonly sources: readonly VfsPathDto[];
  readonly createdAt: number;
}

/** The pending drafts, newest first (the clipboard bar; Paste takes the first). */
export function clipboardDrafts(jobs: readonly JobDto[]): readonly ClipboardDraft[] {
  const drafts: ClipboardDraft[] = [];
  for (const job of jobs) {
    if (job.status !== "draft" || job.draft === undefined) continue;
    drafts.push({
      jobId: job.id,
      mode: job.draft.mode,
      sources: job.draft.sources,
      createdAt: job.createdAt,
    });
  }
  return drafts.sort((a, b) => b.createdAt - a.createdAt || (a.jobId < b.jobId ? -1 : 1));
}

/**
 * What copying or cutting does while drafts exist: with a draft of the same mode the user chooses
 * "New clipboard" or "Add to existing" (the newest such draft); otherwise a new draft is created.
 * A copy is never added to a cut draft or the other way round: that would change what the earlier
 * items do.
 */
export type DraftChoice =
  { readonly kind: "new" } | { readonly kind: "choose"; readonly existing: ClipboardDraft };

export function draftChoice(drafts: readonly ClipboardDraft[], mode: DraftMode): DraftChoice {
  const existing = drafts.find((draft) => draft.mode === mode);
  return existing === undefined ? { kind: "new" } : { kind: "choose", existing };
}

/**
 * The draft a paste or clear acts on: the one named (a clipboard bar button), else for a paste the
 * newest (Ctrl+V), and for a clear only when there is a single draft (clearing is not guessed).
 */
export function draftToUse(
  drafts: readonly ClipboardDraft[],
  purpose: "paste" | "clear",
  targetDraftId?: string,
): ClipboardDraft | undefined {
  if (targetDraftId !== undefined) return drafts.find((draft) => draft.jobId === targetDraftId);
  if (purpose === "paste") return drafts[0];
  return drafts.length === 1 ? drafts[0] : undefined;
}
