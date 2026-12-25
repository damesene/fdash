import {
  PointerSensor,
  type PointerSensorOptions,
  type PointerSensorProps,
  TouchSensor,
} from "@dnd-kit/core";
import { clicksAfterDrag } from "@fdash-app/ui-kit";
import { LONG_PRESS_MS, LONG_PRESS_SLOP_PX } from "@fdash-app/web-core";
import type { PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent } from "react";

/** Whether a drag may start from the item pressed now, per kind of pointer. */
export interface DragStartCheck {
  readonly canStart: (pointer: "mouse" | "touch") => boolean;
}

/** Where the finger of a touch drag is, in viewport coordinates, on every move. */
interface FingerWatch {
  readonly onFinger: (x: number, y: number) => void;
}

function allowed(options: PointerSensorOptions, pointer: "mouse" | "touch"): boolean {
  // The options are the object given to `useSensor` (see `sensorOptions`), so they carry the check.
  const check = options as PointerSensorOptions & Partial<DragStartCheck>;
  return check.canStart?.(pointer) === true;
}

/**
 * dnd-kit's pointer sensor for the mouse and pen only (fingers use {@link LongPressDragSensor}),
 * asking the app whether the pressed row can be dragged.
 */
export class MouseDragSensor extends PointerSensor {
  constructor(props: PointerSensorProps) {
    const clicks = clicksAfterDrag(props);
    super(clicks.props);
    clicks.watch(this);
  }

  static override activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent: event }: ReactPointerEvent, options: PointerSensorOptions): boolean => {
        if (!event.isPrimary || event.button !== 0 || event.pointerType === "touch") return false;
        if (!allowed(options, "mouse")) return false;
        options.onActivation?.({ event });
        return true;
      },
    },
  ];
}

/**
 * dnd-kit's touch sensor started by a long-press (brief 11.7 item 8): only on an item already
 * selected, so a long-press elsewhere still selects. It reports the finger's own position
 * (`onFinger`): dnd-kit's drag delta adds the scrolling of the pager and lists around it, which a
 * drag that switches tabs and scrolls lists would get wrong. Touch events keep going to the
 * pressed row even after it left the page (a tab switched during the drag), so they are read there.
 */
export class LongPressDragSensor extends TouchSensor {
  constructor(props: PointerSensorProps) {
    const clicks = clicksAfterDrag(props);
    super(clicks.props);
    clicks.watch(this);
    const watch = props.options as PointerSensorOptions & Partial<FingerWatch>;
    const target = props.event.target;
    if (watch.onFinger === undefined || target === null) return;
    const report = watch.onFinger;
    const move = (event: Event) => {
      const touch = (event as TouchEvent).touches[0];
      if (touch !== undefined) report(touch.clientX, touch.clientY);
    };
    const stop = () => {
      target.removeEventListener("touchmove", move);
      target.removeEventListener("touchend", stop);
      target.removeEventListener("touchcancel", stop);
    };
    target.addEventListener("touchmove", move, { passive: true });
    target.addEventListener("touchend", stop);
    target.addEventListener("touchcancel", stop);
  }

  static override activators = [
    {
      eventName: "onTouchStart" as const,
      handler: ({ nativeEvent: event }: ReactTouchEvent, options: PointerSensorOptions): boolean => {
        if (event.touches.length > 1 || !allowed(options, "touch")) return false;
        options.onActivation?.({ event });
        return true;
      },
    },
  ];
}

/** Sensor options: the mouse drags after moving a little, a finger after a long-press. */
export function sensorOptions(check: DragStartCheck & FingerWatch) {
  const mouse: PointerSensorOptions & DragStartCheck = {
    activationConstraint: { distance: 6 },
    canStart: check.canStart,
  };
  const touch: PointerSensorOptions & DragStartCheck & FingerWatch = {
    activationConstraint: { delay: LONG_PRESS_MS, tolerance: LONG_PRESS_SLOP_PX },
    canStart: check.canStart,
    onFinger: check.onFinger,
  };
  return { mouse, touch };
}
