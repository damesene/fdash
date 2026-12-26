import { act, fireEvent, within } from "@testing-library/react";
import { vi } from "vitest";

/** Gives each row of `list` a box by its place now (happy-dom lays nothing out), 40 px a row. */
function measureRows(list: HTMLElement): void {
  for (const row of within(list).getAllByRole("listitem"))
    vi.spyOn(row, "getBoundingClientRect").mockImplementation(() => {
      const index = within(list).getAllByRole("listitem").indexOf(row);
      return new DOMRect(0, index * 40, 300, 40);
    });
}

/** Lets the list's zero-delay timers run (the keyboard sensor listens from one). */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Moves `item` with its handle and the keyboard: Space, `key` `times`, Space. */
export async function moveWithKeys(
  list: HTMLElement,
  item: string,
  key: "ArrowUp" | "ArrowDown",
  times: number,
): Promise<void> {
  measureRows(list);
  const handle = within(list).getByRole("button", { name: `Move ${item}` });
  handle.focus();
  fireEvent.keyDown(handle, { code: "Space", key: " " });
  await settle();
  for (let step = 0; step < times; step += 1) {
    fireEvent.keyDown(list.ownerDocument, { code: key, key });
    await settle();
  }
  fireEvent.keyDown(list.ownerDocument, { code: "Space", key: " " });
  await settle();
}
