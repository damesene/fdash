// @vitest-environment happy-dom
import type { JobDto, PlanDto, PluginCommandResultDto } from "@fdash-app/contracts";
import { Button } from "@fdash-app/ui-kit";
import { CommandRegistry, type CoreClient } from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createI18n } from "../../i18n/i18n.ts";
import { renderHookWithApp, renderWithApp } from "../../test-support/render.tsx";
import type { AppContext } from "../../ui/app-shell-parts.ts";
import { PluginDialogs } from "../../ui/plugin-dialogs.tsx";
import { usePlanAnswered } from "./use-plan-answered.ts";
import { type PluginDeps, usePlugins } from "./use-plugins.ts";

afterEach(cleanup);

const { t } = createI18n();
const plan = (id: string): PlanDto => ({
  id,
  title: `Plan ${id}`,
  origin: { kind: "plugin", pluginId: "organizer" },
  operations: [{ type: "mkdir", path: { rootId: "media", segments: ["Movies"] } }],
  conflictPolicy: "skip",
  requiresConfirmation: true,
});
const call = {
  pluginId: "organizer",
  commandId: "organizer.sort",
  request: { selection: [], layout: "dual" as const },
};

function setup() {
  const plans = ["a", "b"];
  const discardPlan = vi.fn(async () => ({ ok: true, value: null }));
  const client = {
    listPlugins: async () => ({ ok: true, value: { plugins: [] } }),
    invokePluginCommand: async () => ({ ok: true, value: { type: "plan", plan: plan(plans.shift() ?? "") } }),
    getPlan: async ({ params }: { params: { id: string } }) => ({ ok: true, value: plan(params.id) }),
    discardPlan,
  } as unknown as Partial<CoreClient>;
  const setNotice = vi.fn();
  const registry = new CommandRegistry<AppContext>();
  const deps = {
    t,
    registry,
    setNotice,
    openFolder: () => undefined,
    pointer: "fine",
    onJobStarted: () => undefined,
  };
  const { result } = renderHookWithApp(() => usePlugins(deps), client);
  return { result, discardPlan, setNotice };
}

describe("usePlugins: plans", () => {
  it("discards a command's plan that comes while another one is open, and names it", async () => {
    const { result, discardPlan, setNotice } = setup();
    await act(async () => result.current.invoke(call));
    await act(async () => result.current.invoke(call));
    expect(result.current.preview?.plan.id).toBe("a");
    expect(discardPlan).toHaveBeenCalledExactlyOnceWith({ params: { id: "b" } });
    const text = "The plan Plan b was discarded, because another one was open. Start it again.";
    expect(setNotice).toHaveBeenCalledExactlyOnceWith(text, "error");
  });

  it("marks the plan of a page's command and one that opens by itself, not what the user asked for", async () => {
    const { result } = setup();
    const unasked = () => result.current.preview?.unasked;
    await act(async () => result.current.invoke(call));
    expect(unasked()).toBe(false);
    act(() => result.current.decide(false));
    await act(async () => result.current.invokeForPage(call, () => true));
    expect(unasked()).toBe(true);
    act(() => result.current.decide(false));
    await act(async () => expect(await result.current.reviewPlan("c")).toBe(true));
    expect(unasked()).toBe(false);
    act(() => result.current.decide(false));
    await act(async () => expect(await result.current.reviewPlan("d", "job", () => false)).toBe(false));
    expect(result.current.preview).toBeNull();
    await act(async () => expect(await result.current.reviewPlan("d", "job", () => true)).toBe(true));
    expect(result.current.preview).toMatchObject({ pageTaskId: "job", unasked: true });
  });
});

const FORM: PluginCommandResultDto = {
  type: "form",
  form: {
    id: "form-1",
    title: "Name it",
    schema: { type: "object", properties: { name: { type: "string", title: "Name" } } },
    values: { name: "valid" },
  },
};

function Shell({ deps, inPage }: { readonly deps: PluginDeps; readonly inPage: () => boolean }) {
  const plugins = usePlugins(deps);
  return (
    <>
      <Button onClick={() => plugins.invoke(call)}>By the user</Button>
      <Button onClick={() => plugins.invokeForPage(call, inPage)}>By a page</Button>
      <PluginDialogs
        plugins={plugins}
        platform={{ copyText: async () => true }}
        formats={{ size: String }}
        onNotice={() => undefined}
      />
    </>
  );
}

/** The dialogs with a button for a command of the user and one of a page. */
function showDialogs(result: PluginCommandResultDto, inPage = () => true) {
  const client = {
    listPlugins: async () => ({ ok: true, value: { plugins: [] } }),
    invokePluginCommand: async () => ({ ok: true, value: result }),
    submitPluginForm: async () => ({ ok: true, value: { type: "plan", plan: plan("a") } }),
    discardPlan: vi.fn(async () => ({ ok: true, value: null })),
    cancelPluginForm: vi.fn(async () => ({ ok: true, value: null })),
  };
  const setNotice = vi.fn();
  const deps = {
    t,
    registry: new CommandRegistry<AppContext>(),
    setNotice,
    openFolder: () => undefined,
    pointer: "fine",
    onJobStarted: () => undefined,
  };
  renderWithApp(<Shell deps={deps} inPage={inPage} />, client as unknown as Partial<CoreClient>);
  const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
  return { client, setNotice, press };
}

describe("usePlugins: a form on the way to a plan", () => {
  const focused = (dialog: HTMLElement) => dialog.ownerDocument.activeElement;

  it("of a page's command keeps the focus off the controls, and so does the plan it leads to", async () => {
    const { press } = showDialogs(FORM);
    await press("By a page");
    const form = screen.getByRole("dialog", { name: "Name it" });
    expect(focused(form)).toBe(form);
    // Enter that was meant for something else sends nothing.
    await act(async () => void fireEvent.keyDown(form, { key: "Enter" }));
    expect(screen.queryByRole("dialog", { name: "Plan: Plan a" })).toBeNull();
    await press("OK");
    const shown = screen.getByRole("dialog", { name: "Plan: Plan a" });
    expect(focused(shown)).toBe(shown);
    expect(within(shown).getByRole("button", { name: "Run" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("of the user's command is answered with Enter, and the plan starts on Run", async () => {
    const { press } = showDialogs(FORM);
    await press("By the user");
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(focused(field)).toBe(field);
    await act(async () => void fireEvent.keyDown(field, { key: "Enter" }));
    const run = screen.getByRole("button", { name: "Run" });
    expect(focused(run)).toBe(run);
    expect(run.getAttribute("aria-disabled")).toBe("false");
  });

  it("is not opened when the user left the page meanwhile, and neither is a plan", async () => {
    const formed = showDialogs(FORM, () => false);
    await formed.press("By a page");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(formed.client.cancelPluginForm).toHaveBeenCalledExactlyOnceWith({
      params: { id: "organizer", formId: "form-1" },
    });
    const text = (title: string) =>
      `${title} was not opened, because you were not in its page any more or a dialog was open. Start it again.`;
    expect(formed.setNotice).toHaveBeenCalledExactlyOnceWith(text("Name it"), "error");
    cleanup();
    const planned = showDialogs({ type: "plan", plan: plan("a") }, () => false);
    await planned.press("By a page");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(planned.client.discardPlan).toHaveBeenCalledExactlyOnceWith({ params: { id: "a" } });
    expect(planned.setNotice).toHaveBeenCalledExactlyOnceWith(text("Plan a"), "error");
  });
});

describe("a preview whose plan is answered in another window", () => {
  const task = { id: "task", result: { planId: "a" } } as unknown as JobDto;
  const started = { id: "a" } as unknown as JobDto;

  it.each([
    [[task, started], "Plan a was started in another window."],
    [[], "Plan a was discarded in another window."],
  ])("closes with a message", async (next, text) => {
    const { result, discardPlan, setNotice } = setup();
    let jobs: readonly JobDto[] = [task];
    const { rerender } = renderHookWithApp(() =>
      usePlanAnswered({ t, jobs, plugins: result.current, post: setNotice }),
    );
    await act(async () => void (await result.current.reviewPlan("a")));
    rerender();
    expect(result.current.preview?.plan.id).toBe("a");
    jobs = next;
    act(() => rerender());
    expect(result.current.preview).toBeNull();
    expect(setNotice).toHaveBeenCalledExactlyOnceWith(text);
    expect(discardPlan).not.toHaveBeenCalled();
  });
});

describe("the dialogs that keep a tab in its window", () => {
  it("are those that show and those on their way", async () => {
    const { result } = setup();
    const { openDialogs } = result.current;
    expect(openDialogs.isNone).toBe(true);
    const opened: boolean[] = [];
    openDialogs.subscribe(() => opened.push(!openDialogs.isNone));
    await act(async () => result.current.invokeForPage(call, () => true));
    expect(result.current.preview?.plan.id).toBe("a");
    // At no moment between the page's call and its preview could the tab leave.
    expect(opened).toEqual([true, true, true]);
  });
});
