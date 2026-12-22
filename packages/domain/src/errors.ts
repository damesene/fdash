/** Every code a {@link DomainError} can carry. The transport maps them to HTTP statuses in one place. */
export const DOMAIN_ERROR_CODES = [
  "NOT_FOUND",
  "ALREADY_EXISTS",
  "PERMISSION_DENIED",
  "OUTSIDE_ROOT",
  "NOT_A_DIRECTORY",
  "ROOT_READ_ONLY",
  "INVALID_NAME",
  "CYCLE",
  "NO_SPACE",
  "IO_ERROR",
  "CANCELLED",
  "CONFLICT",
  "INVALID_TRANSITION",
  "PLUGIN_ERROR",
  "VALIDATION_ERROR",
  "UNSUPPORTED",
  "WORKER_CRASHED",
  "WORKER_UNRESPONSIVE",
  "PROTOCOL_ERROR",
  "PLAN_EXPIRED",
  /** An upload job ended because its bytes stopped coming: the browser went away or fdash restarted (ADR-0029). */
  "UPLOAD_INTERRUPTED",
  /** A download job ended because its browser request is gone: fdash restarted, or it was never fetched (ADR-0033). */
  "DOWNLOAD_INTERRUPTED",
] as const;

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

/**
 * Free-form, JSON-serialisable context, sent to the browser as is. Never contains file contents,
 * secrets, OS paths or raw OS error text (which embeds OS paths): adapters translate OS errors into
 * codes and VfsPaths, and put an OS error code such as `EACCES` in `details.reason` at most.
 */
export type ErrorDetails = Readonly<Record<string, unknown>>;

/**
 * An expected failure, discriminated by `code`. Failures of remote providers (an SFTP connection lost,
 * authentication refused) use `IO_ERROR` with `details.reason`; a dedicated code is added only when the
 * UI must react differently.
 */
export interface DomainError {
  readonly code: DomainErrorCode;
  readonly message: string;
  readonly details?: ErrorDetails;
}

export function domainError(code: DomainErrorCode, message: string, details?: ErrorDetails): DomainError {
  return details === undefined ? { code, message } : { code, message, details };
}

export function isDomainErrorCode(value: string): value is DomainErrorCode {
  return (DOMAIN_ERROR_CODES as readonly string[]).includes(value);
}
