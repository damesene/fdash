import type { ApiError } from "@fdash/contracts";
import type { DomainError, DomainErrorCode } from "@fdash/domain";
import { displayName } from "@fdash/domain";

/** The single place where error codes become HTTP statuses (brief 5.5). */
export const HTTP_STATUS_BY_CODE: Readonly<Record<DomainErrorCode, number>> = {
  NOT_FOUND: 404,
  ALREADY_EXISTS: 409,
  PERMISSION_DENIED: 403,
  OUTSIDE_ROOT: 403,
  NOT_A_DIRECTORY: 409,
  ROOT_READ_ONLY: 403,
  INVALID_NAME: 400,
  CYCLE: 409,
  NO_SPACE: 507,
  IO_ERROR: 500,
  CANCELLED: 409,
  CONFLICT: 409,
  INVALID_TRANSITION: 409,
  PLUGIN_ERROR: 502,
  VALIDATION_ERROR: 400,
  UNSUPPORTED: 501,
  WORKER_CRASHED: 500,
  WORKER_UNRESPONSIVE: 500,
  PROTOCOL_ERROR: 500,
  PLAN_EXPIRED: 410,
  UPLOAD_INTERRUPTED: 409,
  DOWNLOAD_INTERRUPTED: 409,
};

/**
 * Maps a domain error to the wire envelope. Adapters must never put OS paths into `details`
 * (`DomainError` TSDoc); as a second line of defence this drops keys starting with `os` and replaces
 * any occurrence of a configured OS root path in string values with `<root>` (brief 5.1, 12).
 */
export function toApiError(error: DomainError, osPaths: readonly string[] = []): ApiError {
  return {
    error: {
      code: error.code,
      message: redactText(error.message, osPaths),
      ...(error.details === undefined ? {} : { details: redactRecord(error.details, osPaths) }),
    },
  };
}

function redactRecord(
  record: Readonly<Record<string, unknown>>,
  osPaths: readonly string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (/^os([A-Z_]|$)/.test(key)) continue;
    result[key] = redactValue(value, osPaths);
  }
  return result;
}

function redactValue(value: unknown, osPaths: readonly string[]): unknown {
  if (typeof value === "string") return redactText(value, osPaths);
  if (Array.isArray(value)) return value.map((item: unknown) => redactValue(item, osPaths));
  if (typeof value === "object" && value !== null) {
    return redactRecord(value as Readonly<Record<string, unknown>>, osPaths);
  }
  return value;
}

function redactText(text: string, osPaths: readonly string[]): string {
  // Error texts may echo unchecked input; `displayName` keeps them well-formed Unicode (no lone
  // surrogates in JSON) and shows escaped bytes as `\xNN`.
  // Longest first, so a nested root is not half-replaced by its parent; "/" alone is not redacted.
  return [...osPaths]
    .filter((osPath) => osPath.length > 1)
    .sort((a, b) => b.length - a.length)
    .reduce((current, osPath) => current.split(osPath).join("<root>"), displayName(text));
}
