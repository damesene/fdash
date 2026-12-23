import { ok } from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { toRootDto, toUserDto } from "../mapping/dto-mappers.ts";

/** The health check, the caller and the roots it sees. */
export function coreHandlers({
  core,
  version,
}: HandlerContext): Pick<JsonHandlers, "health" | "me" | "listRoots"> {
  return {
    health: () => ok({ status: "ok", version }),
    me: ({ identity }) =>
      ok({ ...toUserDto(identity), limits: { maxUploadFileBytes: core.limits.maxUploadBytes } }),
    listRoots: async ({ identity }) =>
      ok({ roots: (await core.useCases.listRoots.execute(identity)).map(toRootDto) }),
  };
}
