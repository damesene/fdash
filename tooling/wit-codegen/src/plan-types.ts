import type { TypeDef, WitModel } from "./wit-model.ts";
import { referencedTypes } from "./wit-types.ts";

/** The types of a model in two groups, each a file of its own, because one file would be too long to read. */
export interface TypeGroups {
  /** The type `plan` and all that it consists of; empty without that type. They use no type of the other group. */
  readonly plan: readonly TypeDef[];
  readonly others: readonly TypeDef[];
}

/** Both groups keep the order of the model, in which every type stands after those it uses. */
export function groupTypes(model: WitModel): TypeGroups {
  const byName = new Map(model.types.map((def) => [def.name, def]));
  const names = new Set<string>();
  const add = (name: string): void => {
    const def = byName.get(name);
    if (def === undefined || names.has(name)) return;
    names.add(name);
    for (const used of usedBy(def)) add(used);
  };
  add("plan");
  return {
    plan: model.types.filter((def) => names.has(def.name)),
    others: model.types.filter((def) => !names.has(def.name)),
  };
}

/** The types of `plan` that the other group uses, by name. */
export function planTypesInUse({ plan, others }: TypeGroups): string[] {
  const used = new Set(others.flatMap(usedBy));
  return plan.map((def) => def.name).filter((name) => used.has(name));
}

/** Names of the types that the declaration of `def` refers to. */
function usedBy({ body }: TypeDef): string[] {
  switch (body.kind) {
    case "json":
    case "enum":
      return [];
    case "alias":
      return referencedTypes(body.target);
    case "record":
      return body.fields.flatMap((field) => referencedTypes(field.type));
    case "variant":
      return body.cases.flatMap((each) => (each.type === null ? [] : referencedTypes(each.type)));
  }
}
