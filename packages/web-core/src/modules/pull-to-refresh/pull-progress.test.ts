import { describe, expect, it } from "vitest";
import { PULL_TO_REFRESH_PX } from "../../gestures/gesture-constants.ts";
import { moveGesture, startGesture } from "../../gestures/gesture-tracker.ts";
import {
  PULL_MAX_OFFSET_PX,
  PULL_REFRESHING_OFFSET_PX,
  PULL_ROTATION_DEG,
  pullIndicator,
  pullProgress,
  pullProgressAt,
} from "./pull-progress.ts";

const sample = (y: number, x = 200) => ({ pointerType: "touch" as const, x, y, time: 0, viewportWidth: 400 });

describe("pullProgressAt", () => {
  it("shows nothing before the finger moves down", () => {
    expect(pullProgressAt(0)).toBeNull();
    expect(pullProgressAt(-10)).toBeNull();
  });

  it("follows the finger and turns in proportion below the threshold, not armed", () => {
    const half = pullProgressAt(PULL_TO_REFRESH_PX / 2);
    expect(half).toEqual({
      offset: PULL_TO_REFRESH_PX / 2,
      progress: 0.5,
      rotation: PULL_ROTATION_DEG / 2,
      armed: false,
    });
    expect(pullProgressAt(PULL_TO_REFRESH_PX - 1)?.armed).toBe(false);
  });

  it("arms at the threshold and stops turning there", () => {
    const at = pullProgressAt(PULL_TO_REFRESH_PX);
    expect(at).toMatchObject({ progress: 1, rotation: PULL_ROTATION_DEG, armed: true });
    expect(pullProgressAt(PULL_TO_REFRESH_PX * 2)?.rotation).toBe(PULL_ROTATION_DEG);
  });

  it("slides more slowly past the threshold and never farther than the maximum", () => {
    const beyond = pullProgressAt(PULL_TO_REFRESH_PX + 30);
    expect(beyond?.offset).toBe(PULL_TO_REFRESH_PX + 10);
    expect(pullProgressAt(PULL_TO_REFRESH_PX * 10)?.offset).toBe(PULL_MAX_OFFSET_PX);
  });
});

describe("pullProgress", () => {
  it("is a pull only for a vertical move down from the top of the list", () => {
    const top = startGesture(sample(100), { listAtTop: true });
    expect(pullProgress(moveGesture(top, sample(140)))?.offset).toBe(40);
    const scrolled = startGesture(sample(100), { listAtTop: false });
    expect(pullProgress(moveGesture(scrolled, sample(140)))).toBeNull();
    expect(pullProgress(moveGesture(top, sample(60)))).toBeNull();
    expect(pullProgress(moveGesture(top, sample(110, 300)))).toBeNull();
  });
});

describe("pullIndicator", () => {
  it("is hidden without a pull, follows a pull, and rests spinning while a refresh runs", () => {
    expect(pullIndicator(null, false)).toEqual({ phase: "idle", offset: 0, rotation: 0 });
    expect(pullIndicator(pullProgressAt(PULL_TO_REFRESH_PX / 2), false)).toEqual({
      phase: "pulling",
      offset: PULL_TO_REFRESH_PX / 2,
      rotation: PULL_ROTATION_DEG / 2,
    });
    expect(pullIndicator(pullProgressAt(PULL_TO_REFRESH_PX + 3), false).phase).toBe("armed");
    expect(pullIndicator(null, true)).toEqual({
      phase: "refreshing",
      offset: PULL_REFRESHING_OFFSET_PX,
      rotation: 0,
    });
    expect(pullIndicator(pullProgressAt(10), true).phase).toBe("refreshing");
  });
});
