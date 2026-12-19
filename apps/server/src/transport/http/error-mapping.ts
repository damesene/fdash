import type { ApiError } from "@fdash/contracts";
import type { DomainError, DomainErrorCode } from "@fdash/domain";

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
};

export function toApiError(error: DomainError): ApiError {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: { ...error.details } }),
    },
  };
}
