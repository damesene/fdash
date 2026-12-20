// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Checkbox, Field, FieldGroup, FormError, Input, Select } from "./form.tsx";

afterEach(cleanup);

describe("form controls", () => {
  it("names a text field and a select by their field label", () => {
    const changes: string[] = [];
    render(
      <>
        <Field label="Name">
          <Input value="a" onChange={(event) => changes.push(event.target.value)} />
        </Field>
        <Field label="Theme">
          <Select value="light" onChange={(event) => changes.push(event.target.value)}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </Select>
        </Field>
      </>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "b" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Theme" }), { target: { value: "dark" } });
    expect(changes).toEqual(["b", "dark"]);
  });

  it("reports a checkbox's new state", () => {
    const states: boolean[] = [];
    render(
      <Checkbox label="Show hidden" checked={false} onCheckedChange={(checked) => states.push(checked)} />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Show hidden" }));
    expect(states).toEqual([true]);
  });

  it("groups controls under a name and announces errors", () => {
    render(
      <FieldGroup label="This device" boxed>
        <Checkbox label="Touch" checked onCheckedChange={() => undefined} />
        <FormError>Name exists</FormError>
      </FieldGroup>,
    );
    const group = screen.getByRole("group", { name: "This device" });
    expect(within(group).getByRole("checkbox", { name: "Touch" })).toHaveProperty("checked", true);
    expect(within(group).getByRole("alert").textContent).toBe("Name exists");
  });
});
