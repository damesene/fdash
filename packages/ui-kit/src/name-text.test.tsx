// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ChoiceList } from "./choice-list.tsx";
import { FileList } from "./file-list.tsx";
import { rowsOf } from "./test-support/rows-of.ts";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

/** The secondary text is an element of its own beside the name. */
function expectSecondary(inside: HTMLElement) {
  expect(inside.textContent).toBe("D:data");
  expect(within(inside).getByTestId("secondary-text").textContent).toBe("data");
}

describe("a name with a secondary text", () => {
  it.each(["details", "compact"] as const)("%s row: is drawn after the name and read after it", (variant) => {
    render(
      <UiRoot input={variant === "details" ? "fine" : "coarse"} theme="light">
        <FileList
          label="Roots"
          {...rowsOf([
            {
              id: "d",
              name: "D:",
              secondary: "data",
              ext: "",
              size: "",
              modified: "",
              kind: "root",
              icon: "root",
              selected: false,
              hidden: false,
            },
          ])}
          cursorIndex={0}
          cursorAsked={0}
          active
          columns={{ name: "Name", ext: "Ext", size: "Size", mtime: "Modified" }}
          sort={{ key: "name", dir: "asc" }}
          focusToken={0}
          variant={variant}
          onRowClick={() => undefined}
          onRowOpen={() => undefined}
          onSortClick={() => undefined}
          onFocus={() => undefined}
          onPageSize={() => undefined}
        />
      </UiRoot>,
    );
    expectSecondary(screen.getByRole("option", { name: "D:, data" }));
  });

  it("choice: is drawn and read the same way, and a choice without one has its label alone", () => {
    render(
      <ChoiceList
        choices={[
          { id: "d", label: "D:", secondary: "data", onSelect: () => undefined },
          { id: "home", label: "home", onSelect: () => undefined },
        ]}
      />,
    );
    expectSecondary(screen.getByRole("button", { name: "D:, data" }));
    expect(screen.getByRole("button", { name: "home" }).textContent).toBe("home");
  });
});
