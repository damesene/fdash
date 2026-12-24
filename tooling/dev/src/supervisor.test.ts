import { describe, expect, it } from "vitest";
import { type SupervisedChild, Supervisor } from "./supervisor.ts";

class FakeChild implements SupervisedChild {
  stopped: { readonly fromTerminal: boolean } | undefined;
  #listener: (code: number | null) => void = () => undefined;

  onExit(listener: (code: number | null) => void): void {
    this.#listener = listener;
  }

  stop(fromTerminal: boolean): void {
    this.stopped = { fromTerminal };
  }

  exit(code: number | null): void {
    this.#listener(code);
  }
}

/** Lets what waits for a finished build go on. */
const settle = () => new Promise<void>((done) => setImmediate(done));

function setup(development: boolean) {
  const children: FakeChild[] = [];
  const exits: number[] = [];
  const logs: string[] = [];
  const builds: ((good: boolean) => void)[] = [];
  let change: () => void = () => undefined;
  const supervisor = new Supervisor({
    start: () => {
      const child = new FakeChild();
      children.push(child);
      return child;
    },
    log: (message) => logs.push(message),
    exit: (code) => exits.push(code),
    ...(development
      ? {
          development: {
            build: () => new Promise<boolean>((done) => builds.push(done)),
            watch: (onChange: () => void) => {
              change = onChange;
            },
          },
        }
      : {}),
  });
  void supervisor.start();
  const finishBuild = async (good: boolean) => {
    builds.at(-1)?.(good);
    await settle();
  };
  return { supervisor, children, exits, logs, builds, finishBuild, change: () => change() };
}

describe("Supervisor", () => {
  it("starts the server again after a controlled restart (exit code 75)", () => {
    const { children, exits } = setup(false);
    children[0]?.exit(75);
    expect(children).toHaveLength(2);
    expect(exits).toEqual([]);
  });

  it("outside development, ends with the server's code on any other exit", () => {
    const { children, exits } = setup(false);
    children[0]?.exit(1);
    expect(children).toHaveLength(1);
    expect(exits).toEqual([1]);
  });

  it("stops the server on a signal and exits with its code", () => {
    const { supervisor, children, exits } = setup(false);
    supervisor.stop(true);
    expect(children[0]?.stopped).toEqual({ fromTerminal: true });
    children[0]?.exit(0);
    expect(exits).toEqual([0]);
    expect(children).toHaveLength(1);
  });
});

describe("Supervisor in development", () => {
  it("starts the server only after a good build", async () => {
    const { children, finishBuild, change } = setup(true);
    expect(children).toHaveLength(0);
    await finishBuild(false);
    expect(children).toHaveLength(0);
    change();
    await finishBuild(true);
    expect(children).toHaveLength(1);
  });

  it("replaces the server after a change has been built, and not before", async () => {
    const { children, finishBuild, change } = setup(true);
    await finishBuild(true);
    change();
    await settle();
    expect(children[0]?.stopped).toBeUndefined();
    await finishBuild(true);
    expect(children[0]?.stopped).toEqual({ fromTerminal: false });
    children[0]?.exit(null);
    expect(children).toHaveLength(2);
  });

  it("keeps the running server when a build fails", async () => {
    const { children, logs, finishBuild, change } = setup(true);
    await finishBuild(true);
    change();
    await finishBuild(false);
    expect(children[0]?.stopped).toBeUndefined();
    expect(logs.at(-1)).toContain("the server of the last good build stays");
  });

  it("builds one at a time, and once more after changes during a build", async () => {
    const { children, builds, finishBuild, change } = setup(true);
    change();
    change();
    expect(builds).toHaveLength(1);
    await finishBuild(true);
    expect(builds).toHaveLength(2);
    expect(children).toHaveLength(0);
    await finishBuild(true);
    expect(builds).toHaveLength(2);
    expect(children).toHaveLength(1);
  });

  it("waits for a change after a crash", async () => {
    const { children, exits, finishBuild, change } = setup(true);
    await finishBuild(true);
    children[0]?.exit(1);
    expect(exits).toEqual([]);
    expect(children).toHaveLength(1);
    change();
    await finishBuild(true);
    expect(children).toHaveLength(2);
  });

  it("ends at once while there is no server, and starts none afterwards", async () => {
    const { supervisor, children, exits, finishBuild } = setup(true);
    supervisor.stop(true);
    expect(exits).toEqual([0]);
    await finishBuild(true);
    expect(children).toHaveLength(0);
  });
});
