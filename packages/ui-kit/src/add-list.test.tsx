// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AddList } from "./add-list.tsx";

afterEach(cleanup);

describe("AddList", () => {
  it("lists the items with an Add button each that reports the item's id", () => {
    const added: string[] = [];
    render(
      <AddList
        label="Plugin commands"
        items={[
          { id: "plugin.zip.extractHere", label: "Unpack here", icon: { name: "command", plugin: true } },
          { id: "plugin.checksum.sha256", label: "SHA-256", icon: "command" },
        ]}
        addLabel={(item) => `Add ${item}`}
        onAdd={(id) => added.push(id)}
      />,
    );
    const list = screen.getByRole("list", { name: "Plugin commands" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["Unpack here", "SHA-256"]);
    fireEvent.click(within(list).getByRole("button", { name: "Add SHA-256" }));
    expect(added).toEqual(["plugin.checksum.sha256"]);
  });

  it("draws nothing without items", () => {
    render(<AddList label="Plugin commands" items={[]} addLabel={(item) => item} onAdd={() => undefined} />);
    expect(screen.queryByRole("list")).toBeNull();
  });
});
