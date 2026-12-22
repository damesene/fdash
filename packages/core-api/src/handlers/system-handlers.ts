import { ok } from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { restartToDto } from "../mapping/dto-mappers.ts";

type SystemRoutes = "getRestartState" | "requestRestart" | "cancelRestart";

/**
 * The controlled restart (brief 8.4, 11.11; API 4.2.0): its state, a request in mode `now` or
 * `afterJobs`, and cancelling a scheduled one. The restart starts after the answer is sent.
 */
export function systemHandlers({ core }: HandlerContext): Pick<JsonHandlers, SystemRoutes> {
  const { useCases } = core;
  return {
    getRestartState: async ({ identity }) => {
      const state = await useCases.getRestartState.execute(identity);
      return state.ok ? ok(restartToDto(state.value)) : state;
    },
    requestRestart: async ({ identity, body }) => {
      const state = await useCases.requestRestart.execute(identity, body.mode);
      return state.ok ? ok(restartToDto(state.value)) : state;
    },
    cancelRestart: async ({ identity }) => {
      const state = await useCases.cancelRestart.execute(identity);
      return state.ok ? ok(restartToDto(state.value)) : state;
    },
  };
}
