import { SCREEN_LIMITS, SCREEN_ROOT, type ScreenElement } from "@fdash-app/contracts";
import { childrenOf, type ScreenDescription } from "./description.ts";

type Elements = Pick<ScreenDescription, "elements">;

/**
 * Why a description cannot be drawn, though each of its elements is right by itself: whoever walks from an element to those
 * inside it has to come to an end, and to each of them once.
 */
export function structureProblem({ elements }: Elements): string | undefined {
  if (elements.size > SCREEN_LIMITS.elements)
    return `It has ${elements.size} elements, and ${SCREEN_LIMITS.elements} are the most`;
  const placed = new Set<string>([SCREEN_ROOT]);
  for (const element of elements.values())
    for (const id of childrenOf(element)) {
      if (placed.has(id)) return `The element '${id}' stands in more than one place`;
      placed.add(id);
    }
  // Each has one place, and those it begins with have none, so this ends.
  const reached = new Set<string>();
  let level: readonly string[] = [SCREEN_ROOT, ...[...elements.keys()].filter((id) => !placed.has(id))];
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth > SCREEN_LIMITS.depth) return `Its elements lie more than ${SCREEN_LIMITS.depth} levels deep`;
    for (const id of level) reached.add(id);
    level = inside({ elements }, level);
  }
  // Those that stand in each other form a ring, which nothing leads to.
  const lost = [...placed].find((id) => !reached.has(id));
  return lost === undefined ? undefined : `The element '${lost}' stands inside itself`;
}

/** The ids of what stands in the details of a split, at any depth. */
export function idsInDetails(screen: Elements): ReadonlySet<string> {
  const known = DETAILS.get(screen.elements);
  if (known !== undefined) return known;
  const ids = new Set<string>();
  for (const element of screen.elements.values()) {
    if (element.type !== "split" || element.details === undefined) continue;
    for (let level = element.details.children; level.length > 0; level = inside(screen, level))
      for (const id of level) ids.add(id);
  }
  DETAILS.set(screen.elements, ids);
  return ids;
}

const DETAILS = new WeakMap<ReadonlyMap<string, ScreenElement>, ReadonlySet<string>>();

const inside = ({ elements }: Elements, ids: readonly string[]): string[] =>
  ids.flatMap((id) => {
    const element = elements.get(id);
    return element === undefined ? [] : childrenOf(element);
  });
