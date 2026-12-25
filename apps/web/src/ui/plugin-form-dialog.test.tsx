// @vitest-environment happy-dom
import type { PluginCommandResultDto } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { OpenPluginForm } from "../features/plugins/use-plugin-form.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { PluginFormDialog } from "./plugin-form-dialog.tsx";

afterEach(cleanup);

const shown: OpenPluginForm = {
  unasked: false,
  pluginId: "zip",
  form: {
    id: "form-1",
    title: "Pack into zip",
    schema: {
      type: "object",
      properties: {
        name: { type: "string", title: "Archive name" },
        level: { type: "integer", title: "Level" },
      },
      required: ["name"],
    },
    values: { name: "photos.zip" },
  },
};

function show(answer: (values: unknown) => Awaited<ReturnType<CoreClient["submitPluginForm"]>>) {
  const calls: unknown[] = [];
  const outcomes: PluginCommandResultDto[] = [];
  let closed = 0;
  const client: Partial<CoreClient> = {
    submitPluginForm: async ({ params: { id: pluginId, formId }, body }) => {
      calls.push(["submit", pluginId, formId, body]);
      return answer(body.values);
    },
    cancelPluginForm: async ({ params: { id: pluginId, formId } }) => {
      calls.push(["cancel", pluginId, formId]);
      return { ok: true, value: null };
    },
  };
  renderWithApp(
    <PluginFormDialog
      shown={shown}
      onOutcome={(_pluginId, result) => outcomes.push(result)}
      onFailed={() => undefined}
      onClose={() => {
        closed += 1;
      }}
    />,
    client,
  );
  return {
    calls,
    outcomes,
    closed: () => closed,
    dialog: () => screen.getByRole("dialog", { name: "Pack into zip" }),
  };
}

describe("PluginFormDialog (brief 8.6)", () => {
  it("starts from the plugin's values and sends the answer; the command's outcome follows", async () => {
    const { calls, outcomes, dialog } = show(() => ({ ok: true, value: { type: "none" } }));
    const name = within(dialog()).getByRole("textbox", { name: "Archive name" });
    expect(name).toHaveProperty("value", "photos.zip");
    fireEvent.change(name, { target: { value: "trip.zip" } });
    fireEvent.change(within(dialog()).getByRole("textbox", { name: "Level" }), { target: { value: "5" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(outcomes).toEqual([{ type: "none" }]));
    expect(calls).toEqual([["submit", "zip", "form-1", { values: { name: "trip.zip", level: 5 } }]]);
  });

  it("shows problems at their fields: its own before sending, the core's after", async () => {
    const { calls, dialog } = show(() => ({
      ok: false,
      error: {
        kind: "api",
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Some values are not valid",
        details: { problems: [{ key: "name", message: "Must not contain '/'" }] },
      },
    }));
    const name = within(dialog()).getByRole("textbox", { name: "Archive name" });
    fireEvent.change(name, { target: { value: "" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
    expect(dialog().textContent).toContain("Required");
    expect(calls).toEqual([]);
    fireEvent.change(name, { target: { value: "a/b" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(dialog().textContent).toContain("Must not contain '/'"));
  });

  it("closes the form in the core on Cancel", async () => {
    const { calls, closed, dialog } = show(() => ({ ok: true, value: { type: "none" } }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(calls).toEqual([["cancel", "zip", "form-1"]]));
    expect(closed()).toBe(1);
  });
});
