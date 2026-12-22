import { routes } from "@fdash/contracts";
import { ok } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { restartToDto } from "../mappers.ts";
import { type HttpContext, registerRoute } from "../register-route.ts";

/**
 * The controlled restart (brief 8.4, 11.11; API 4.2.0): its state, a request in mode `now` or
 * `afterJobs`, and cancelling a scheduled one. The restart starts after the answer is sent.
 */
export function registerSystemRoutes(app: FastifyInstance, context: HttpContext): void {
  const { useCases } = context.core;

  registerRoute(app, context, routes.getRestartState, async ({ identity }) => {
    const state = await useCases.getRestartState.execute(identity);
    return state.ok ? ok(restartToDto(state.value)) : state;
  });

  registerRoute(app, context, routes.requestRestart, async ({ identity, body }) => {
    const state = await useCases.requestRestart.execute(identity, body.mode);
    return state.ok ? ok(restartToDto(state.value)) : state;
  });

  registerRoute(app, context, routes.cancelRestart, async ({ identity }) => {
    const state = await useCases.cancelRestart.execute(identity);
    return state.ok ? ok(restartToDto(state.value)) : state;
  });
}
