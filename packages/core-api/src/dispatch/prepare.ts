import type { IdentityProvider, RequestMeta } from "@fdash-app/application";
import type { RouteContract } from "@fdash-app/contracts";
import { type DomainError, domainError, type Result, type UserIdentity } from "@fdash-app/domain";
import type { z } from "zod";
import type { ApiRequest, RouteInput } from "./api-types.ts";

/**
 * Checks a request against its route contract and resolves the caller through the
 * `IdentityProvider`, in the order every transport shares: identity, revision, params, query, body.
 */
export async function prepareInput<C extends RouteContract>(
  identity: IdentityProvider,
  contract: C,
  request: ApiRequest,
  meta: RequestMeta,
): Promise<Result<RouteInput<C>, DomainError>> {
  let caller: UserIdentity | undefined;
  if (contract.identity !== "none") {
    const identified = await identity.identify(meta);
    if (!identified.ok) return identified;
    caller = identified.value;
  }
  const baseRevision = readRevision(contract, request.baseRevision);
  if (!baseRevision.ok) return baseRevision;
  const params = parsePart(contract.params, request.params, "params");
  if (!params.ok) return params;
  const query = parsePart(contract.query, request.query, "query");
  if (!query.ok) return query;
  const body = parsePart(contract.body, request.body, "body");
  if (!body.ok) return body;
  return {
    ok: true,
    value: {
      params: params.value,
      query: query.value,
      body: body.value,
      identity: caller,
      baseRevision: baseRevision.value,
      idempotencyKey: request.idempotencyKey,
    } as RouteInput<C>,
  };
}

function readRevision(contract: RouteContract, given: unknown): Result<number | undefined, DomainError> {
  if (contract.revision === undefined) return { ok: true, value: undefined };
  if (given === undefined) {
    return contract.revision === "required"
      ? {
          ok: false,
          error: domainError(
            "VALIDATION_ERROR",
            "This change needs If-Match with the revision it is based on",
            { reason: "ifMatchRequired" },
          ),
        }
      : { ok: true, value: undefined };
  }
  return typeof given === "number" && Number.isInteger(given) && given >= 0
    ? { ok: true, value: given }
    : { ok: false, error: domainError("VALIDATION_ERROR", 'If-Match must name one revision, such as "3"') };
}

function parsePart(
  schema: z.ZodType | undefined,
  value: unknown,
  part: string,
): Result<unknown, DomainError> {
  if (schema === undefined) {
    return { ok: true, value: undefined };
  }
  const parsed = schema.safeParse(value ?? {});
  if (parsed.success) {
    return { ok: true, value: parsed.data };
  }
  return {
    ok: false,
    error: domainError("VALIDATION_ERROR", `Invalid request ${part}`, {
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    }),
  };
}
