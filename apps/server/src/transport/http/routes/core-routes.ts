import { routes } from "@fdash/contracts";
import { ok } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { toRootDto, toUserDto } from "../mappers.ts";
import { type HttpContext, registerRoute } from "../register-route.ts";

export function registerCoreRoutes(app: FastifyInstance, context: HttpContext, version: string): void {
  registerRoute(app, context, routes.health, () => ok({ status: "ok", version }));

  registerRoute(app, context, routes.me, ({ identity }) => ok(toUserDto(identity)));

  registerRoute(app, context, routes.listRoots, async ({ identity }) =>
    ok({ roots: (await context.core.useCases.listRoots.execute(identity)).map(toRootDto) }),
  );
}
