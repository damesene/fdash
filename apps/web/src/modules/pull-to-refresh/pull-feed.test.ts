import { moveGesture, PULL_TO_REFRESH_PX, startGesture } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { PullFeed } from "./pull-feed.ts";

const sample = (y: number, time: number) => ({
  pointerType: "touch" as const,
  x: 200,
  y,
  time,
  viewportWidth: 400,
});

/** The gesture state of a finger pulled `distance` px down from y 100 at the list's top. */
function pulled(distance: number, listAtTop = true) {
  const start = startGesture(sample(100, 0), { listAtTop });
  return moveGesture(moveGesture(start, sample(100 + distance / 2, 10)), sample(100 + distance, 20));
}

describe("the pull feed", () => {
  it("tells the spinner where the pull is, once per position, and when it ends", () => {
    const feed = new PullFeed();
    const seen: string[] = [];
    feed.listen({
      onPull: (pull) => seen.push(pull === null ? "none" : pull.armed ? "armed" : "pulling"),
      onRefresh: () => seen.push("refresh"),
    });
    feed.move(pulled(PULL_TO_REFRESH_PX / 2));
    feed.move(pulled(PULL_TO_REFRESH_PX / 2));
    feed.move(pulled(PULL_TO_REFRESH_PX));
    feed.move(null);
    feed.end("refresh");
    expect(seen).toEqual(["pulling", "armed", "none", "refresh"]);
  });

  it("ignores gestures that are no pull at the list's top, other ends and a spinner gone", () => {
    const feed = new PullFeed();
    const seen: string[] = [];
    const stop = feed.listen({ onPull: () => seen.push("pull"), onRefresh: () => seen.push("refresh") });
    feed.move(pulled(PULL_TO_REFRESH_PX, false));
    feed.end("scroll");
    expect(seen).toEqual([]);
    stop();
    feed.move(pulled(PULL_TO_REFRESH_PX));
    feed.end("refresh");
    expect(seen).toEqual([]);
  });
});
