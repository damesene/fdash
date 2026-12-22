import type { UserDataItem } from "@fdash-app/application";
import { checkUserDataValue, findUserData, maxValueBytes, type UserDataItemDto } from "@fdash-app/contracts";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";

type UserDataRoutes = "getUserData" | "saveUserDocument" | "saveUserDataItem" | "deleteUserDataItem";

/**
 * Features' per-user data (ADR-0032): one set of routes for every declared key. A value is checked
 * here, at the boundary, with its key's declaration (`defineUserData`: schema and size); the use
 * cases check access, the key and its shape.
 */
export function userDataHandlers({ core }: HandlerContext): Pick<JsonHandlers, UserDataRoutes> {
  const { useCases, userDataDefinitions } = core;
  const checkValue = (key: string, value: unknown): Result<unknown, DomainError> => {
    const definition = findUserData(userDataDefinitions, key);
    // An unknown key is the use case's `NOT_FOUND`; nothing to check here.
    if (definition === undefined) return ok(value);
    const checked = checkUserDataValue(definition, value, maxValueBytes(definition));
    return checked.ok
      ? ok(checked.value)
      : err(domainError("VALIDATION_ERROR", `Invalid ${key}: ${checked.problem}`, { key }));
  };

  return {
    getUserData: async ({ identity, params }) => {
      const data = await useCases.getUserData.execute(identity, params.key);
      if (!data.ok) return data;
      return data.value.shape === "document"
        ? ok({ shape: "document" as const, key: params.key, ...data.value.document })
        : ok({ shape: "collection" as const, key: params.key, items: data.value.items.map(toItemDto) });
    },

    saveUserDocument: async ({ identity, params, body, baseRevision }) => {
      const value = checkValue(params.key, body.value);
      if (!value.ok) return value;
      const saved = await useCases.saveUserDocument.execute(identity, params.key, value.value, baseRevision);
      return saved.ok ? ok({ shape: "document" as const, key: params.key, ...saved.value }) : saved;
    },

    saveUserDataItem: async ({ identity, params, body, baseRevision }) => {
      const value = checkValue(params.key, body.value);
      if (!value.ok) return value;
      const saved = await useCases.saveUserDataItem.execute(
        identity,
        params.key,
        { id: params.id, value: value.value },
        baseRevision,
      );
      return saved.ok ? ok(toItemDto(saved.value)) : saved;
    },

    deleteUserDataItem: async ({ identity, params, baseRevision }) => {
      const deleted = await useCases.deleteUserDataItem.execute(
        identity,
        params.key,
        params.id,
        baseRevision,
      );
      return deleted.ok ? ok(null) : deleted;
    },
  };
}

function toItemDto(item: UserDataItem): UserDataItemDto {
  return { id: item.id, revision: item.revision, updatedAt: item.updatedAt, value: item.value };
}
