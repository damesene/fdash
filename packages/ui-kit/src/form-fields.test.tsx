// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type FormFieldInput, type FormFieldItem, FormFields } from "./form-fields.tsx";

afterEach(cleanup);

const fields: readonly FormFieldItem[] = [
  { id: "name", label: "Archive name", kind: "text", required: true, description: "Ends in .zip" },
  { id: "key", label: "API key", kind: "password", note: "Set" },
  { id: "level", label: "Level", kind: "number", problem: "Enter a whole number" },
  { id: "fast", label: "Fast", kind: "checkbox" },
  {
    id: "mode",
    label: "Mode",
    kind: "select",
    options: [
      { id: "store", label: "Store" },
      { id: "deflate", label: "Deflate" },
    ],
  },
  {
    id: "tags",
    label: "Tags",
    kind: "checkboxes",
    options: [
      { id: "x", label: "X" },
      { id: "y", label: "Y" },
    ],
  },
  { id: "lines", label: "Folders", kind: "lines" },
];

function show(values: Readonly<Record<string, FormFieldInput>>) {
  const changes: [string, FormFieldInput][] = [];
  render(<FormFields fields={fields} values={values} onChange={(id, value) => changes.push([id, value])} />);
  return changes;
}

describe("FormFields", () => {
  it("draws a named control per field with its help, note and problem", () => {
    show({ name: "a.zip", key: "", level: "x", fast: true, mode: "", tags: ["y"], lines: ["a", "b"] });
    expect(screen.getByRole("textbox", { name: "Archive name" })).toHaveProperty("value", "a.zip");
    expect(screen.getByRole("textbox", { name: "Archive name" }).getAttribute("aria-required")).toBe("true");
    expect(screen.getByLabelText("API key")).toHaveProperty("type", "password");
    const level = screen.getByRole("textbox", { name: "Level" });
    expect(level.getAttribute("aria-invalid")).toBe("true");
    const described = (level.getAttribute("aria-describedby") ?? "").split(" ");
    expect(described.map((id) => level.ownerDocument.getElementById(id)?.textContent)).toEqual([
      "Enter a whole number",
    ]);
    expect(screen.getByRole("checkbox", { name: "Fast" })).toHaveProperty("checked", true);
    expect(screen.getByRole("combobox", { name: "Mode" })).toHaveProperty("value", "");
    expect(screen.getByRole("checkbox", { name: "Y" })).toHaveProperty("checked", true);
    expect(screen.getByRole("textbox", { name: "Folders" })).toHaveProperty("value", "a\nb");
    expect(screen.getByRole("group", { name: "Tags" })).toBeDefined();
  });

  it("reports each change by field id", () => {
    const changes = show({ name: "", key: "", level: "", fast: false, mode: "", tags: [], lines: [] });
    fireEvent.change(screen.getByRole("textbox", { name: "Archive name" }), { target: { value: "b.zip" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Fast" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Mode" }), { target: { value: "store" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "X" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Folders" }), { target: { value: "a\nb\n" } });
    expect(changes).toEqual([
      ["name", "b.zip"],
      ["fast", true],
      ["mode", "store"],
      ["tags", ["x"]],
      ["lines", ["a", "b", ""]],
    ]);
  });
});
