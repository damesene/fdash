import { type Direction, SchemaComparison } from "./compare-schemas.ts";
import type { ApiShape, Change, JsonSchema } from "./shape.ts";

/** Every change between two shapes of an API, the breaking ones first. */
export function compareShapes(before: ApiShape, after: ApiShape): readonly Change[] {
  const schemas = new SchemaComparison(before.types, after.types);
  const changes = [
    ...texts(before.facts, after.facts, "addition"),
    ...texts(before.demands, after.demands, "breaking"),
    ...named(schemas, before.takes, after.takes, "takes"),
    ...named(schemas, before.gives, after.gives, "gives"),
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

/** What an API takes or gives by name; the schemas of a name are compared by `schemas`. */
function named(
  schemas: SchemaComparison,
  before: Readonly<Record<string, JsonSchema>>,
  after: Readonly<Record<string, JsonSchema>>,
  direction: Direction,
): Change[] {
  const gone: Change[] = [];
  for (const [name, schema] of Object.entries(before)) {
    const now = after[name];
    if (now === undefined) gone.push({ kind: "breaking", text: `${name}: is gone` });
    else schemas.compare(schema, now, direction, name);
  }
  return [...gone, ...added(before, after, "addition")];
}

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
