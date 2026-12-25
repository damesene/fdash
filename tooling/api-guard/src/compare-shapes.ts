import { SchemaComparison } from "./compare-schemas.ts";
import { sameShape } from "./same-shape.ts";
import type { ApiShape, Change, JsonSchema } from "./shape.ts";
import { ANSWER } from "./wit-shape.ts";

/** Every change between two shapes of an API, the breaking ones first; one that no rule names is breaking as well. */
export function compareShapes(before: ApiShape, after: ApiShape): readonly Change[] {
  const changes = knownChanges(before, after);
  if (changes.length > 0 || sameShape(before, after)) return changes;
  return [{ kind: "breaking", text: UNCLASSIFIED }];
}

const UNCLASSIFIED =
  "something that the comparison has no rule for (see the difference that pnpm api:update makes, and add the rule to compare-schemas.ts)";

/** The changes that the rules find. */
export function knownChanges(before: ApiShape, after: ApiShape): readonly Change[] {
  const schemas = new SchemaComparison(before.types, after.types);
  const changes = [
    ...texts(before.facts, after.facts, "addition"),
    ...texts(before.demands, after.demands, "breaking"),
    ...taken(schemas, before, after),
    ...given(schemas, before, after),
    ...events(before, after),
    ...schemas.changes,
  ];
  return changes.sort((a, b) => Number(a.kind === "addition") - Number(b.kind === "addition"));
}

type Texts = Readonly<Record<string, string>>;

function texts(before: Texts, after: Texts, whenNew: Change["kind"]): Change[] {
  const old = Object.entries(before).flatMap(([name, text]): Change[] => {
    const now = after[name];
    if (now === text) return [];
    const what = now === undefined ? "is gone" : `was "${text}" and is "${now}"`;
    return [{ kind: "breaking", text: `${name}: ${what}` }];
  });
  return [...old, ...added(before, after, whenNew)];
}

const added = (before: object, after: object, kind: Change["kind"]): Change[] =>
  Object.keys(after)
    .filter((name) => !(name in before))
    .map((name) => ({ kind, text: `${name}: is new` }));

/** What an API gives by name; the schemas of a name are compared by `schemas`. */
function given(schemas: SchemaComparison, before: ApiShape, after: ApiShape): Change[] {
  const changes: Change[] = [];
  for (const name of new Set([...Object.keys(before.gives), ...Object.keys(after.gives)])) {
    const [old, now] = [before.gives[name], after.gives[name]];
    if (old !== undefined && now !== undefined) schemas.compare(old, now, "gives", name);
    else if (hasOwnFact(before, name) !== hasOwnFact(after, name)) continue;
    else if (now === undefined) changes.push({ kind: "breaking", text: `${name}: is gone` });
    else changes.push({ kind: "addition", text: `${name}: is new` });
  }
  return changes;
}

/**
 * What an API takes by name. `GET /jobs, query` is a part of `GET /jobs`: where that was there before, a new part is
 * something more to send, or a new limit, for those who use it already.
 */
function taken(schemas: SchemaComparison, before: ApiShape, after: ApiShape): Change[] {
  const changes: Change[] = [];
  for (const name of new Set([...Object.keys(before.takes), ...Object.keys(after.takes)])) {
    const [old, now] = [before.takes[name], after.takes[name]];
    if (old !== undefined && now !== undefined) schemas.compare(old, now, "takes", name);
    else if (hasOwner(before, name) && hasOwner(after, name) && isAnswer(name))
      // Older plugins answer as before: nothing where a record is read now, or the other way round.
      changes.push({ kind: "breaking", text: `${name}: is ${old === undefined ? "new" : "gone"}` });
    else if (hasOwner(before, name) && hasOwner(after, name))
      schemas.compare(old ?? nothingLike(now), now ?? nothingLike(old), "takes", name);
    else if (hasOwnFact(before, name) !== hasOwnFact(after, name)) continue;
    else if (now === undefined) changes.push({ kind: "breaking", text: `${name}: is gone` });
    else changes.push({ kind: "addition", text: `${name}: is new` });
  }
  return changes;
}

/** Whether a text of the shape is about the owner of the part. When the owner comes or goes, that text says so already. */
function hasOwnFact({ facts, demands }: ApiShape, name: string): boolean {
  const [owner = ""] = name.split(", ");
  return owner in facts || owner in demands;
}

/** Whether the shape has what the part belongs to: a route, a call of pages, a key of the user data. */
function hasOwner({ facts, demands, takes }: ApiShape, name: string): boolean {
  const [owner = "", part] = name.split(", ");
  return part !== undefined && (owner in facts || owner in demands || owner in takes);
}

/** Whether the part is what a plugin's function answers (`wit-shape.ts`), and not something that is sent to fdash. */
const isAnswer = (name: string) => name.endsWith(ANSWER);

/** What a part that is not there says: no field to send, or no limit. */
const nothingLike = (part: JsonSchema | undefined): JsonSchema =>
  part !== undefined && "maximum" in part && !("type" in part) ? {} : { type: "object" };

function events(before: ApiShape, after: ApiShape): Change[] {
  const changes = added(before.events, after.events, "addition");
  for (const [name, event] of Object.entries(before.events)) {
    const now = after.events[name];
    if (now === undefined) {
      changes.push({ kind: "breaking", text: `event ${name}: is gone` });
    } else if (now.version > event.version) {
      const versions = `${event.version} and is ${now.version}`;
      changes.push({
        kind: "addition",
        text: `event ${name}: its version was ${versions}, so older clients load their state again`,
      });
    } else if (now.version < event.version) {
      changes.push({ kind: "breaking", text: `event ${name}: its version went back to ${now.version}` });
    } else {
      // On its own, as a type that changed may be fine elsewhere because of a new version there.
      const payload = new SchemaComparison(before.types, after.types);
      payload.compare(event.payload, now.payload, "gives", `event ${name}`);
      changes.push(
        ...payload.changes.map(({ kind, text }) => ({
          kind,
          text: `${text}${kind === "breaking" ? ` (seen in the event ${name}, whose version may rise instead)` : ""}`,
        })),
      );
    }
  }
  return changes;
}
