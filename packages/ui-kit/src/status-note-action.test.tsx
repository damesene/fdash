// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StatusBand, StatusLine } from "./status-line.tsx";

afterEach(cleanup);

const note = (calls: string[]) => ({
  kind: "info" as const,
  text: "Tab set “Work” opened.",
  action: { label: "Undo", onAction: () => calls.push("undo") },
});

describe("a message's action", () => {
  it("is a button after the message's text on a status line", () => {
    const calls: string[] = [];
    render(
      <StatusLine count="8 items" messages={{ label: "Messages", note: note(calls), replacesCount: true }} />,
    );
    const messages = screen.getByRole("status", { name: "Messages" });
    expect(messages.textContent).toBe("Tab set “Work” opened.Undo");
    fireEvent.click(within(messages).getByRole("button", { name: "Undo" }));
    expect(calls).toEqual(["undo"]);
  });

  it("is a button after the message's text on the desktop's band", () => {
    const calls: string[] = [];
    render(<StatusBand messages={{ label: "Messages", note: note(calls) }} />);
    fireEvent.click(
      within(screen.getByRole("status", { name: "Messages" })).getByRole("button", { name: "Undo" }),
    );
    expect(calls).toEqual(["undo"]);
  });

  it("is not there without an action", () => {
    render(<StatusBand messages={{ label: "Messages", note: { kind: "info", text: "Saved." } }} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
