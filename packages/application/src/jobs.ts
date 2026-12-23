import type { ConflictResolution, EntryName, NameProblem, VfsPath } from "@fdash-app/domain";

/**
 * A question a running job asks the user: a conflict while copying, a name the target root cannot
 * store, or a plugin task's choice.
 */
export type JobQuestion = ConflictQuestion | InvalidNameQuestion | ChoiceQuestion;

/** An item exists where a copy or move would write. */
export interface ConflictQuestion {
  readonly questionId: string;
  readonly kind: "conflict";
  readonly source: VfsPath;
  readonly target: VfsPath;
  /** Facts that help the user decide; sizes in bytes, times in ms since the epoch. */
  readonly sourceSize?: number;
  readonly targetSize?: number;
  readonly sourceMtimeMs?: number;
  readonly targetMtimeMs?: number;
}

/**
 * A copy or move would write a name the target root cannot store (G45), found in the scan phase
 * before any byte is written. Answered with a {@link ConflictAnswer} of `skip` or `rename` (to
 * `suggestedName`); `applyToAll` answers every other such name of the job the same way.
 */
export interface InvalidNameQuestion {
  readonly questionId: string;
  readonly kind: "invalidName";
  readonly source: VfsPath;
  /** Where the item would go, with the name the root refuses. */
  readonly target: VfsPath;
  readonly problem: NameProblem;
  readonly suggestedName: EntryName;
}

/** A plugin task asks the user to pick one of a few choices (WIT `job.ask`, M5). */
export interface ChoiceQuestion {
  readonly questionId: string;
  readonly kind: "choice";
  readonly title: string;
  readonly message: string;
  readonly choices: readonly { readonly id: string; readonly label: string }[];
  readonly defaultChoice?: string;
}

/** The user's answer to a {@link JobQuestion}. */
export type JobAnswer = ConflictAnswer | ChoiceAnswer;

export interface ConflictAnswer {
  readonly questionId: string;
  readonly resolution: ConflictResolution;
  /** Apply the same resolution to every remaining conflict of the job. */
  readonly applyToAll: boolean;
}

export interface ChoiceAnswer {
  readonly questionId: string;
  /** The id of one of the question's choices. */
  readonly choice: string;
}

/** Whether an answer fits the question it answers (its kind and, for a choice, an offered id). */
export function answerFits(question: JobQuestion, answer: JobAnswer): boolean {
  if (question.kind === "conflict") return "resolution" in answer;
  if (question.kind === "invalidName") return "resolution" in answer && answer.resolution !== "overwrite";
  return "choice" in answer && question.choices.some((choice) => choice.id === answer.choice);
}
