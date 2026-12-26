import { emitInterfaces, emitTypes, groupTypes, loadModel } from "@fdash-app/wit-codegen";
import { declarationFacts } from "./declaration-facts.ts";

/** One of each kind of name, type and answer. Never change it: the fingerprints hold what is made from it. */
const SAMPLE = `package sample:notation@1.0.0;
interface types {
  type json = string;
  type item-id = u32;
  record plugin-error { message: string }
  variant kind-of-item { plain, with-text(string), with-items(list<option<item-id>>) }
  enum level { low, very-high }
  record full-item { item-id: item-id, kind: kind-of-item, file-size: option<u64>, when: s64, data: json }
}
interface item-store {
  use types.{full-item, item-id, json, plugin-error};
  get-item: async func(id: item-id, max-size: option<u32>) -> result<option<full-item>, plugin-error>;
  set-item: async func(item: full-item) -> result<_, plugin-error>;
  get-data: async func() -> result<json, plugin-error>;
  tell: func(text: string);
}
interface item-handler {
  use types.{full-item, level, plugin-error};
  handle: async func(level: level, item: option<full-item>) -> result<option<string>, plugin-error>;
}
world base { import item-store; export item-handler; }
world plugin { include base; }
`;

/**
 * How the WIT is written in JavaScript: names in camel case, `{ tag, val }`, an absent option. The fingerprint holds the
 * WIT, not the TypeScript made from it, so a change of the generator alone would pass unseen without this.
 */
export function notationFacts(): Record<string, string> {
  const model = loadModel([{ name: "sample.wit", source: SAMPLE }]);
  const facts = declarationFacts("sample.ts", emitTypes(groupTypes(model)) + emitInterfaces(model));
  return Object.fromEntries(Object.entries(facts).map(([name, text]) => [`notation of ${name}`, text]));
}
