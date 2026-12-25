import { readFile } from "node:fs/promises";

/**
 * What the first form of a plugin in JavaScript answered in each round of a test with damaged input, recorded before
 * that form was removed. docs/testing.md "Plugins in Rust" says when an answer may change.
 */
interface RecordedAnswers<Answer> {
  /** Every different answer once. */
  readonly answers: readonly Answer[];
  /** For each round, which of them it was. */
  readonly rounds: readonly number[];
}

const file = (name: string) => readFile(new URL(`recorded/${name}`, import.meta.url));

/** The answer of each round. */
export async function recordedAnswers<Answer>(name: string): Promise<(round: number) => Answer> {
  const { answers, rounds } = JSON.parse(String(await file(name))) as RecordedAnswers<Answer>;
  return (round) => {
    const answer = answers[rounds[round] ?? -1];
    if (answer === undefined) throw new Error(`${name} has no answer for round ${round}`);
    return answer;
  };
}

/** An archive or a picture that the answers are about. */
export const recordedInput = async (name: string): Promise<Uint8Array> => Uint8Array.from(await file(name));
