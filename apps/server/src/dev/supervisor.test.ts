import { describe, expect, it } from "vitest";
import { type SupervisedChild, Supervisor } from "./supervisor.ts";

class FakeChild implements SupervisedChild {
  killed = false;
  #listener: (code: number | null) => void = () => undefined;

  onExit(listener: (code: number | null) => void): void {
    this.#listener = listener;
  }

  kill(): void {
    this.killed = true;
  }

  exit(code: number | null): void {
    this.#listener(code);
  }
}

function setup(watching: boolean) {
  const children: FakeChild[] = [];
  const exits: number[] = [];
  let change: () => void = () => undefined;
  const supervisor = new Supervisor({
    start: () => {
      const child = new FakeChild();
      children.push(child);
      return child;
    },
    log: () => undefined,
    exit: (code) => exits.push(code),
    ...(watching
      ? {
          watch: (onChange: () => void) => {
            change = onChange;
          },
        }
      : {}),
  });
  supervisor.start();
  return { supervisor, children, exits, change: () => change() };
}

describe("Supervisor", () => {
  it("starts the server again after a controlled restart (exit code 75)", () => {
    const { children, exits } = setup(false);
    children[0]?.exit(75);
    expect(children).toHaveLength(2);
    expect(exits).toEqual([]);
  });

  it("without watching, ends with the server's code on any other exit", () => {
    const { children, exits } = setup(false);
    children[0]?.exit(1);
    expect(children).toHaveLength(1);
    expect(exits).toEqual([1]);
  });

  it("while watching, waits for a change after a crash and restarts on a change", () => {
    const { children, exits, change } = setup(true);
    children[0]?.exit(1);
    expect(exits).toEqual([]);
    change();
    expect(children).toHaveLength(2);
    change();
    expect(children[1]?.killed).toBe(true);
    children[1]?.exit(null);
    expect(children).toHaveLength(3);
  });

  it("stops the server on a signal and exits with its code", () => {
    const { supervisor, children, exits } = setup(true);
    supervisor.stop();
    expect(children[0]?.killed).toBe(true);
    children[0]?.exit(0);
    expect(exits).toEqual([0]);
    expect(children).toHaveLength(1);
  });
});
