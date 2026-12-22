import type { DomainError, Entry, Result } from "@fdash-app/domain";
import { domainError } from "@fdash-app/domain";

/** A failed upload, thrown through the idempotency cache so it is not remembered. */
export class FailedUpload extends Error {
  readonly error: DomainError;
  constructor(error: DomainError) {
    super(error.message);
    this.error = error;
  }
}

/** Attempts before a request that keeps meeting other requests' failures gives up. */
export const MAX_UPLOAD_ATTEMPTS = 3;

/**
 * Runs `attempt` through the idempotency cache until this request has an outcome: a remembered
 * success (its own or an earlier request's) or a failure of its own. A request that waited for an
 * earlier one with the same key and saw it fail tries again with its own body. `ran` tells whether
 * this request's body was consumed.
 */
export async function runRemembered(
  attempt: (state: { ran: boolean }) => Promise<Result<unknown, DomainError>>,
): Promise<{ readonly result: Result<Entry, DomainError>; readonly ran: boolean }> {
  let failure = domainError("CONFLICT", "The upload was retried too often at the same time");
  for (let index = 0; index < MAX_UPLOAD_ATTEMPTS; index += 1) {
    const state = { ran: false };
    try {
      const outcome = await attempt(state);
      return { result: (outcome.ok ? outcome.value : outcome) as Result<Entry, DomainError>, ran: state.ran };
    } catch (error) {
      if (!(error instanceof FailedUpload)) throw error;
      if (state.ran) return { result: { ok: false, error: error.error }, ran: true };
      failure = error.error;
    }
  }
  return { result: { ok: false, error: failure }, ran: false };
}
