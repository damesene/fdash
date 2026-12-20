// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DetailList } from "./detail-list.tsx";

afterEach(cleanup);

describe("DetailList", () => {
  it("pairs every term with its value, in order", () => {
    render(
      <DetailList
        items={[
          ["Name", "a.txt"],
          ["Size", "3 KB"],
        ]}
      />,
    );
    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual(["Name", "Size"]);
    expect(screen.getAllByRole("definition").map((value) => value.textContent)).toEqual(["a.txt", "3 KB"]);
  });
});
