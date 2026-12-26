// @vitest-environment happy-dom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useTypedAt } from "./use-typed-at.ts";

afterEach(cleanup);

/** Every text that a program wrote into the field, which is what makes a browser forget its undo. */
function watched() {
  const written: string[] = [];
  const field = {
    get value() {
      return "x";
    },
    set value(next: string) {
      written.push(next);
    },
    selectionStart: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  return { control: { current: field as unknown as HTMLInputElement }, written };
}

it("forgets what could be undone when another session hears of the typing, and only then", () => {
  const { control, written } = watched();
  const session = () => ({ change: () => undefined });
  const first = session();
  const typed = (typing: ReturnType<typeof session> | undefined) =>
    ({ control, id: "title", isMultiline: false, draft: undefined, value: "x", typing }) as const;
  const { rerender } = renderHook(useTypedAt, { initialProps: typed(first) });
  // On its way to another window, and back in the same session.
  rerender(typed(undefined));
  rerender(typed(first));
  expect(written).toEqual([]);
  rerender(typed(undefined));
  rerender(typed(session()));
  expect(written).toEqual(["x ", "x"]);
});
