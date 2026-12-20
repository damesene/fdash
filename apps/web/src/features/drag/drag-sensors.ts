import { PointerSensor, type PointerSensorOptions, TouchSensor } from "@dnd-kit/core";
import { LONG_PRESS_MS, LONG_PRESS_SLOP_PX } from "@fdash/web-core";
import type { PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent } from "react";

/** Whether a drag may start from the item pressed now, per kind of pointer. */
export interface DragStartCheck {
  readonly canStart: (pointer: "mouse" | "touch") => boolean;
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
 * selected, so a long-press elsewhere still selects.
 */
export class LongPressDragSensor extends TouchSensor {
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
export function sensorOptions(check: DragStartCheck) {
  const mouse: PointerSensorOptions & DragStartCheck = {
    activationConstraint: { distance: 6 },
    canStart: check.canStart,
  };
  const touch: PointerSensorOptions & DragStartCheck = {
    activationConstraint: { delay: LONG_PRESS_MS, tolerance: LONG_PRESS_SLOP_PX },
    canStart: check.canStart,
  };
  return { mouse, touch };
}
