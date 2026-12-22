import { pathsFromDto, toPathDto } from "@fdash/adapters-node";
import type { TabSet } from "@fdash/application";
import { routes, type TabSetDto } from "@fdash/contracts";
import { ok } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { type HttpContext, registerRoute } from "../register-route.ts";

/**
 * Saved tab sets of the caller (brief 9, 11.7): user data with revisions in `If-Match`
 * (ADR-0019), like the settings.
 */
export function registerUserDataRoutes(app: FastifyInstance, context: HttpContext): void {
  const { useCases } = context.core;

  registerRoute(app, context, routes.listTabSets, async ({ identity }) => {
    const sets = await useCases.listTabSets.execute(identity);
    return sets.ok ? ok({ tabSets: sets.value.map(toTabSetDto) }) : sets;
  });

  registerRoute(app, context, routes.saveTabSet, async ({ identity, params, body, baseRevision }) => {
    const left = pathsFromDto(body.panels[0]);
    if (!left.ok) return left;
    const right = pathsFromDto(body.panels[1]);
    if (!right.ok) return right;
    const saved = await useCases.saveTabSet.execute(
      identity,
      { id: params.id, name: body.name, panels: [left.value, right.value] },
      baseRevision,
    );
    return saved.ok ? ok(toTabSetDto(saved.value)) : saved;
  });

  registerRoute(app, context, routes.deleteTabSet, async ({ identity, params, baseRevision }) => {
    const deleted = await useCases.deleteTabSet.execute(identity, params.id, baseRevision);
    return deleted.ok ? ok(null) : deleted;
  });
}

function toTabSetDto(set: TabSet): TabSetDto {
  return {
    id: set.id,
    name: set.name,
    panels: [set.panels[0].map(toPathDto), set.panels[1].map(toPathDto)],
    updatedAt: set.updatedAt,
    revision: set.revision,
  };
}
