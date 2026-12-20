import { describe, expect, it } from "vitest";
import { HistoryBackEntries, type HistoryWindow } from "./history-back-entries.ts";

/** A history like the browser's: `back` pops an entry and sends `popstate` later. */
function fakeWindow() {
  const stack: unknown[] = [null];
  const listeners = new Set<() => void>();
  const pending: (() => void)[] = [];
  const window: HistoryWindow = {
    history: {
      get state() {
        return stack.at(-1);
      },
      pushState: (state: unknown) => void stack.push(state),
      back: () => {
        pending.push(() => {
          stack.pop();
          for (const listener of [...listeners]) listener();
        });
      },
    },
    addEventListener: (_type, listener) => void listeners.add(listener),
    removeEventListener: (_type, listener) => void listeners.delete(listener),
  };
  return {
    window,
    stack,
    listeners,
    /** The user presses back. */
    userBack() {
      window.history.back();
    },
    /** The browser delivers what `back` started. */
    flush() {
      for (const step of pending.splice(0)) step();
    },
  };
}

describe("HistoryBackEntries", () => {
  it("runs the entry's handler once when the user goes back, and stops listening", () => {
    const fake = fakeWindow();
    const entries = new HistoryBackEntries(fake.window);
    let backs = 0;
    const remove = entries.push(() => {
      backs += 1;
    });
    expect(fake.stack).toHaveLength(2);
    fake.userBack();
    fake.flush();
    expect(backs).toBe(1);
    expect(fake.stack).toHaveLength(1);
    // Removing it afterwards does nothing (no extra back).
    remove();
    fake.flush();
    expect(fake.stack).toHaveLength(1);
    expect(fake.listeners.size).toBe(0);
  });

  it("removes its entry when no longer needed, without running the handler", () => {
    const fake = fakeWindow();
    const entries = new HistoryBackEntries(fake.window);
    let backs = 0;
    const remove = entries.push(() => {
      backs += 1;
    });
    remove();
    fake.flush();
    expect(backs).toBe(0);
    expect(fake.stack).toEqual([null]);
    expect(fake.listeners.size).toBe(0);
    // A later back of the user leaves the page as usual: no handler of ours runs.
    entries.push(() => {
      backs += 1;
    })();
    fake.flush();
    expect(backs).toBe(0);
  });

  it("keeps the state of the entry it was pushed on and marks its own", () => {
    const fake = fakeWindow();
    fake.window.history.pushState({ app: 1 }, "");
    new HistoryBackEntries(fake.window).push(() => undefined);
    expect(fake.window.history.state).toEqual({ app: 1, fdashBackEntry: 1 });
  });
});
