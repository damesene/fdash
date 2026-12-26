import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import {
  encodeQuery,
  ListPluginsResponseSchema,
  ScreenUpdateSchema,
  type WsServerMessage,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { EventClient } from "../harness/events.ts";
import { addPlugin } from "../harness/plugins.ts";
import { change, refusal } from "../harness/requests.ts";

type Changed = Extract<WsServerMessage, { type: "screen.changed" }>["payload"];

const updateOf = ({ update }: Changed) => ScreenUpdateSchema.safeParse(update).data;

/** The same screen in both runtimes. */
const PLUGINS = [
  ["JavaScript", "screens"],
  ["WebAssembly", "wasm-screens"],
] as const;

/** A plugin describes a screen, and fdash draws it; the core carries what each tells the other (ADR-0050). */
describe.each(PLUGINS)("a described screen of a plugin in %s", { timeout: 60_000 }, (_runtime, id) => {
  const SCREEN = `/plugins/${id}/screens/${id}.echo`;
  const core = useTestedCore({
    plugins: true,
    prepare: ({ plugins }) =>
      addPlugin(plugins, "wasm-screens", "wasm", { commands: [], uses: ["screens"], screens: ["echo"] }),
  });
  const open = (session: string, screen = SCREEN) =>
    change(core(), "POST", screen, { session, opening: { locale: "en", state: { step: 2 } } });
  const say = (session: string, ...messages: object[]) =>
    change(core(), "POST", `${SCREEN}/messages`, { session, messages });
  const close = (session: string) => change(core(), "DELETE", `${SCREEN}${encodeQuery({ session })}`);
  const press = (n: number, id: string) => ({ n, type: "press", id, seen: 1 });

  /** An open screen and what it shows. */
  const opened = async () => {
    const events = await EventClient.welcomed(core());
    const session = randomUUID();
    expect((await open(session)).status).toBe(204);
    const told = (matches: (message: Changed) => boolean) =>
      events
        .next("screen.changed", ({ payload }) => payload.session === session && matches(payload))
        .then(({ payload }) => payload);
    const said = async (version: number) => {
      const { update } = await told((change) => updateOf(change)?.version === version);
      const [element] = ScreenUpdateSchema.parse(update).elements ?? [];
      return element?.type === "text" ? (JSON.parse(element.text) as unknown) : undefined;
    };
    // Before it the plugin only waits, to see that nothing comes.
    const first = await said(1);
    return { events, session, first, said, ended: () => told(({ ended }) => ended !== undefined) };
  };

  it("is told in the list of plugins, with the command that opens it", async () => {
    const { plugins } = ListPluginsResponseSchema.parse(await (await core().request("/plugins")).json());
    const plugin = plugins.find((each) => each.id === "screens");
    expect(plugin?.screens).toEqual([{ id: "screens.echo", title: "Echo" }]);
    expect(plugin?.commands).toMatchObject([{ id: "screens.open", page: "screens.echo" }]);
  });

  it("gets what it is opened with and each message once, and tells what it shows", async () => {
    const { events, session, first, said } = await opened();
    const opening = { locale: "en", state: { step: 2 } };
    expect(first).toEqual({ screenId: `${id}.echo`, opening, none: [] });
    expect((await say(session, press(1, "a"), press(2, "b"))).status).toBe(204);
    // Once more, as after an answer that was lost.
    expect((await say(session, press(2, "b"), press(3, "c"))).status).toBe(204);
    expect((await say(session)).status).toBe(204);
    expect(await Promise.all([2, 3, 4].map(said))).toMatchObject([{ id: "a" }, { id: "b" }, { id: "c" }]);
    expect((await close(session)).status).toBe(204);
    events.close();
  });

  it("hears of selected and pasted cells as they were told", async () => {
    const { events, session, said } = await opened();
    const all = { n: 1, type: "select", id: "0", seen: 1, selected: true };
    const paste = { n: 2, type: "paste", id: "0", seen: 1, row: "a", columns: ["b"], lines: [["x"], ["y"]] };
    await say(session, all, paste);
    expect(await Promise.all([2, 3].map(said))).toEqual([all, paste]);
    await refusal(await say(session, { ...paste, n: 3, lines: [] }), 400, "VALIDATION_ERROR");
    await close(session);
    events.close();
  });

  it("ends when it is closed, and its session is free again", async () => {
    const { events, session, ended } = await opened();
    await refusal(await open(session), 409, "ALREADY_EXISTS");
    expect((await close(session)).status).toBe(204);
    expect((await ended()).ended).toEqual({});
    await refusal(await say(session, press(1, "a")), 404, "NOT_FOUND");
    // Closing one that is not open is no error.
    expect((await close(session)).status).toBe(204);
    expect((await open(session)).status).toBe(204);
    events.close();
  });

  it("says why it ended", async () => {
    const failing = await opened();
    await say(failing.session, press(1, "fail"));
    expect((await failing.ended()).ended?.error?.message).toContain("No more");
    failing.events.close();

    const ending = await opened();
    await say(ending.session, press(1, "end"));
    expect((await ending.ended()).ended).toEqual({});
    ending.events.close();
  });

  it("ends with the process of its plugin, and opens again", async () => {
    const { events, session, ended } = await opened();
    await say(session, press(1, "crash"));
    expect((await ended()).ended?.error?.code).toBe("PLUGIN_ERROR");
    events.close();
    // The core says how long the process of a plugin that crashed rests.
    const early = await EventClient.welcomed(core());
    const resting = randomUUID();
    await open(resting);
    const { payload } = await early.next("screen.changed", (message) => message.payload.session === resting);
    const wait = Number(payload.ended?.error?.details?.retryAfterMs);
    expect(wait).toBeGreaterThan(0);
    early.close();
    await setTimeout(wait);
    const again = await opened();
    expect(again.first).toMatchObject({ screenId: `${id}.echo` });
    again.events.close();
  });

  it("ends when the plugin takes nothing any more", async () => {
    const { events, session, said, ended } = await opened();
    await say(session, press(1, "hang"));
    await said(2);
    await say(session, press(2, "a"));
    expect((await ended()).ended?.error?.code).toBe("PLUGIN_ERROR");
    events.close();
  });

  it("is refused when the plugin has none of that name", async () => {
    await refusal(await open(randomUUID(), `/plugins/${id}/screens/${id}.other`), 404, "NOT_FOUND");
    await refusal(await open(randomUUID(), `/plugins/missing/screens/${id}.echo`), 404, "NOT_FOUND");
    await refusal(await open("no id"), 400, "VALIDATION_ERROR");
  });
});
