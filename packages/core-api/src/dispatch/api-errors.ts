import type { Logger } from "@fdash-app/application";
import type { ApiError, RouteContract } from "@fdash-app/contracts";
import { type DomainError, domainError, type Result } from "@fdash-app/domain";
import { toApiError } from "../mapping/api-error.ts";
import type { ApiOutcome } from "./api-types.ts";

/**
 * Turns domain errors into the error bodies of the contracts, the same for every transport: OS
 * paths redacted (`toApiError`), refused requests logged. A transport maps the code to its own
 * status (HTTP: `HTTP_STATUS_BY_CODE` in apps/server).
 */
export class ApiErrors {
  readonly #logger: Logger;
  readonly #osPaths: readonly string[];

  constructor(logger: Logger, osPaths: readonly string[]) {
    this.#logger = logger;
    this.#osPaths = osPaths;
  }

  body(error: DomainError): ApiError {
    if (error.code === "PERMISSION_DENIED") {
      this.#logger.warn("Request rejected", { reason: error.message, details: error.details ?? {} });
    }
    return toApiError(error, this.#osPaths);
  }

  outcome<T>(result: Result<T, DomainError>): ApiOutcome<T> {
    return result.ok ? result : { ok: false, error: this.body(result.error) };
  }

  /**
   * Checks a response against its route contract before it leaves, so both sides of the wire are
   * checked against the same schema. A mismatch is a bug: logged, and answered as `PROTOCOL_ERROR`.
   */
  response(contract: RouteContract, value: unknown): Result<unknown, DomainError> {
    if (contract.response === null) return { ok: true, value: null };
    const checked = contract.response.safeParse(value);
    if (checked.success) return { ok: true, value: checked.data };
    this.#logger.error("Response does not match its contract", {
      route: contract.path,
      issues: checked.error.issues.map((issue) => issue.message),
    });
    return { ok: false, error: domainError("PROTOCOL_ERROR", "Internal response validation failed") };
  }
}
