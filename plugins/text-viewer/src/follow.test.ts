import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileReplaced } from "./file-bytes.ts";
import { ASK_EVERY_MS, Follow } from "./follow.ts";

class Log {
  size = 100;
  known = 100;
  /** The end of what is scrolled to. */
  at = 0;
  isSeen = true;
  grownWhileGoing = 0;
  error: unknown;
  readonly refresh = vi.fn(() => {
    if (this.error !== undefined) return Promise.reject(this.error as Error);
    this.known = this.size;
    return Promise.resolve();
  });
  readonly startAnew = vi.fn(() => {
    this.error = undefined;
    this.known = this.size;
    this.at = this.size;
    return Promise.resolve();
  });
  readonly tell = vi.fn();
  readonly fail = vi.fn();

  readonly follow = new Follow({
    isAt: (end) => this.at >= end,
    isSeen: () => this.isSeen,
    refresh: this.refresh,
    toEnd: () => {
      const shown = this.known;
      this.at = shown;
      // Any read may tell of a larger file.
      this.known += this.grownWhileGoing;
      this.size += this.grownWhileGoing;
      return Promise.resolve(shown);
    },
    startAnew: this.startAnew,
    tell: this.tell,
    fail: this.fail,
  });
}

describe("Follow", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const second = () => vi.advanceTimersByTimeAsync(ASK_EVERY_MS);

  it("goes to the end, asks once a second and stays there", async () => {
    const log = new Log();
    await log.follow.toggle();
    expect(log.at).toBe(100);
    log.size = 150;
    await second();
    expect(log.at).toBe(150);
    await second();
    expect(log.refresh).toHaveBeenCalledTimes(3);
    await log.follow.toggle();
    await second();
    expect(log.refresh).toHaveBeenCalledTimes(3);
  });

  it("goes on when the file grows while its end is being shown", async () => {
    const log = new Log();
    log.grownWhileGoing = 7;
    await log.follow.toggle();
    for (let step = 0; step < 5; step += 1) {
      const { at } = log;
      await second();
      expect(log.at).toBeGreaterThan(at);
    }
  });

  it("pauses while the reader is elsewhere or the page is hidden, and goes on", async () => {
    const log = new Log();
    await log.follow.toggle();
    log.refresh.mockClear();
    log.at = 10;
    log.follow.look();
    await second();
    expect(log.refresh).not.toHaveBeenCalled();
    log.at = 100;
    log.isSeen = false;
    log.follow.look();
    await second();
    expect(log.refresh).not.toHaveBeenCalled();
    log.isSeen = true;
    log.follow.look();
    await second();
    expect(log.refresh).toHaveBeenCalledTimes(1);
    expect(log.follow.isOn).toBe(true);
  });

  it("does not move a reader who scrolled up while the answer was on its way", async () => {
    const log = new Log();
    await log.follow.toggle();
    log.size = 150;
    log.refresh.mockImplementationOnce(() => {
      log.known = 150;
      log.at = 10;
      return Promise.resolve();
    });
    await second();
    expect(log.at).toBe(10);
  });

  it("starts anew with a file that took the place of the old one", async () => {
    const log = new Log();
    await log.follow.toggle();
    log.size = 20;
    log.error = new FileReplaced();
    await second();
    expect(log.startAnew).toHaveBeenCalledTimes(1);
    expect(log.tell).toHaveBeenLastCalledWith("The file was started anew.");
    log.size = 30;
    await second();
    expect(log.at).toBe(30);
  });

  it("bears that the file is missing for a moment, and gives up after ten seconds", async () => {
    const log = new Log();
    await log.follow.toggle();
    log.error = new Error("HTTP 404");
    for (let step = 0; step < 5; step += 1) await second();
    log.error = undefined;
    await second();
    expect(log.follow.isOn).toBe(true);
    expect(log.fail).not.toHaveBeenCalled();
    log.error = new Error("HTTP 404");
    for (let step = 0; step < 10; step += 1) await second();
    expect(log.follow.isOn).toBe(false);
    expect(log.fail).toHaveBeenCalledWith(log.error);
  });
});
