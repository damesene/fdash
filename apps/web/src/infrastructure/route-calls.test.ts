import { routes } from "@fdash-app/contracts";
import { HAND_WRITTEN_ROUTES } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import type { CallRequest, RouteCaller } from "./route-caller.ts";
import { routeCalls } from "./route-calls.ts";

/** A caller that records what each derived call sends and answers nothing useful. */
function recordingCaller() {
  const sent: { readonly contract: unknown; readonly request: CallRequest }[] = [];
  const caller = {
    call: async (contract: unknown, request: CallRequest) => {
      sent.push({ contract, request });
      return { ok: true, value: null };
    },
  } as unknown as RouteCaller;
  return { caller, sent };
}

describe("routeCalls (B7)", () => {
  it("has one call per JSON route, leaving out stream routes and the hand-written ones", () => {
    const calls = routeCalls(recordingCaller().caller);
    const handWritten: readonly string[] = HAND_WRITTEN_ROUTES;
    const expected = Object.entries(routes)
      .filter(([name, contract]) => !("streaming" in contract) && !handWritten.includes(name))
      .map(([name]) => name)
      .sort();
    expect(Object.keys(calls).sort()).toEqual(expected);
    expect(Object.keys(calls)).not.toContain("installPlugin");
    expect(Object.keys(calls)).not.toContain("pluginFileUrl");
  });

  it("sends the route's contract with the request and the call's signal", async () => {
    const { caller, sent } = recordingCaller();
    const calls = routeCalls(caller);
    const controller = new AbortController();
    await calls.answerJob(
      { params: { id: "j1" }, body: { questionId: "q1", resolution: "skip", applyToAll: false } },
      { signal: controller.signal },
    );
    await calls.listRoots();
    expect(sent).toEqual([
      {
        contract: routes.answerJob,
        request: {
          params: { id: "j1" },
          body: { questionId: "q1", resolution: "skip", applyToAll: false },
          signal: controller.signal,
        },
      },
      { contract: routes.listRoots, request: { signal: undefined } },
    ]);
  });
});
