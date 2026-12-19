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
] as const;

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

/** Free-form, JSON-serialisable context. Never contains file contents or secrets. */
export type ErrorDetails = Readonly<Record<string, unknown>>;

/** An expected failure, discriminated by `code`. */
export interface DomainError {
  readonly code: DomainErrorCode;
  readonly message: string;
  readonly details?: ErrorDetails;
}

export function domainError(
  code: DomainErrorCode,
  message: string,
  details?: ErrorDetails,
): DomainError {
  return details === undefined ? { code, message } : { code, message, details };
}

export function isDomainErrorCode(value: string): value is DomainErrorCode {
  return (DOMAIN_ERROR_CODES as readonly string[]).includes(value);
}
