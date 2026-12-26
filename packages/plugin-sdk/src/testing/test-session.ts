import type { JsonValue, ScreenMessage, ScreenOpening, ScreenUpdate } from "@fdash-app/contracts";
import type { ScreenDefinition } from "../screen/screen.ts";
import { ScreenSession } from "../screen/screen-session.ts";

/** A message as a test writes it; the numbers come by themselves, `seen` only where the user saw an older update. */
export type Said = ScreenMessage extends infer M
  ? M extends ScreenMessage
    ? Omit<M, "n" | "seen"> & { readonly seen?: number }
    : never
  : never;

/** A session with a store in memory and a clock that only goes on when a test says so. */
export class TestSession {
  readonly updates: ScreenUpdate[] = [];
  readonly kv: StoredData;
  readonly log: string[] = [];
  readonly session: ScreenSession;
  #timers: { readonly at: number; readonly run: () => void }[] = [];
  #now = 0;
  #n = 0;

  constructor(
    definition: ScreenDefinition,
    stored: Record<string, JsonValue>,
    opening: Partial<ScreenOpening>,
    around: {
      readonly settings?: () => JsonValue;
      /** The data of a harness, whose tasks have it as `user/owner/<key>`. */
      readonly stored?: ReadonlyMap<string, JsonValue>;
    } = {},
  ) {
    // A harness lets authors only read its data.
    const { stored: shared } = around;
    this.kv =
      shared === undefined
        ? new StoredData(new Map(), "")
        : new StoredData(shared as Map<string, JsonValue>, "user/owner/");
    for (const [key, value] of Object.entries(stored)) this.kv.set(key, value);
    this.session = new ScreenSession(
      definition,
      { locale: "en", ...opening },
      {
        kv: {
          get: async (key) => structuredClone(this.kv.get(key)),
          set: async (key, value) => this.kv.set(key, structuredClone(value)),
          delete: async (key) => this.kv.delete(key),
          list: async (prefix = "") =>
            [...this.kv].flatMap(([key]) => (key.startsWith(prefix) ? [key] : [])).sort(),
        },
        settings: async () => around.settings?.() ?? {},
        log: { write: (level, message) => void this.log.push(`${level} ${message}`) },
        now: () => this.#now,
        timer: (ms, run) => {
          const timer = { at: this.#now + ms, run };
          this.#timers.push(timer);
          return () => {
            this.#timers = this.#timers.filter((one) => one !== timer);
          };
        },
        update: (update) => void this.updates.push(structuredClone(update)),
      },
    );
  }

  /** What the screen saved last. */
  get state(): JsonValue | undefined {
    const calls = this.updates.flatMap(({ calls: all = [] }) => all);
    const last = calls.findLast((call) => call.name === "saveState");
    return last?.name === "saveState" ? (last.state as JsonValue) : undefined;
  }

  /** Lets everything that can go on do so, and the clock pass `ms`. */
  async pass(ms = 0): Promise<void> {
    const end = this.#now + ms;
    for (;;) {
      await settled();
      const next = this.#timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
      if (next === undefined) break;
      this.#timers = this.#timers.filter((one) => one !== next);
      this.#now = next.at;
      next.run();
    }
    this.#now = end;
  }

  /** Sends messages as one batch and answers the updates they led to at once and within `ms`. */
  async say(said: readonly Said[], ms = 30): Promise<ScreenUpdate[]> {
    const before = this.updates.length;
    const seen = this.updates.at(-1)?.version ?? 0;
    const messages = said.map((message) => {
      this.#n += 1;
      return numbered(message, this.#n, seen);
    });
    this.session.receive(messages);
    await this.pass(ms);
    return this.updates.slice(before);
  }
}

/** What is stored for the user: in a harness its tasks have it as `user/owner/<key>`, beside other data. */
class StoredData implements Iterable<[string, JsonValue]> {
  readonly #all: Map<string, JsonValue>;
  readonly #prefix: string;

  constructor(all: Map<string, JsonValue>, prefix: string) {
    this.#all = all;
    this.#prefix = prefix;
  }

  get = (key: string) => this.#all.get(this.#prefix + key);
  set = (key: string, value: JsonValue) => void this.#all.set(this.#prefix + key, value);
  delete = (key: string) => void this.#all.delete(this.#prefix + key);

  *[Symbol.iterator](): Iterator<[string, JsonValue]> {
    for (const [key, value] of this.#all)
      if (key.startsWith(this.#prefix)) yield [key.slice(this.#prefix.length), value];
  }
}

/** Messages of the user say what they saw, the others have no `seen`. */
export function numbered(said: Said, n: number, seen: number): ScreenMessage {
  const ofOthers = ["rows", "answer", "job", "files", "plan", "settings", "locale", "repeat"];
  return { ...(ofOthers.includes(said.type) ? {} : { seen }), ...said, n } as ScreenMessage;
}

/** Promises settle in turns; a handful of them is more than any chain of the runtime has. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
}
