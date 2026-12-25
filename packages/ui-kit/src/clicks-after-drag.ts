import type { PointerSensorProps } from "@dnd-kit/core";

/** What a pointer or touch sensor of dnd-kit keeps on the document (it does not declare the type). */
interface DocumentListeners {
  readonly documentListeners: { readonly removeAll: () => void };
}

/**
 * Lets the first click after a drag through. The browser may send a click for the release that ends
 * a drag, and dnd-kit stops it, but by stopping every click on the document until a timer of 50 ms has
 * run: a quick click on something else, or any click while the page is too busy to run the timer, was
 * lost. The click of the release comes before the next press, so the next press (or key) ends that.
 *
 * Every sensor made of dnd-kit's `PointerSensor` or `TouchSensor` uses it: it gives `props` to `super`
 * and then calls `watch(this)`.
 */
export function clicksAfterDrag(props: PointerSensorProps): {
  readonly props: PointerSensorProps;
  readonly watch: (sensor: object) => void;
} {
  let stopped: DocumentListeners | null = null;
  const { target } = props.event;
  const view = target instanceof Node ? target.ownerDocument?.defaultView : null;
  const pressed = () => {
    view?.removeEventListener("pointerdown", pressed, true);
    view?.removeEventListener("keydown", pressed, true);
    stopped?.documentListeners.removeAll();
  };
  // Only once the drag is over: a second finger during it ends nothing.
  const over = () => {
    view?.addEventListener("pointerdown", pressed, true);
    view?.addEventListener("keydown", pressed, true);
  };
  return {
    props: {
      ...props,
      onEnd: () => {
        over();
        props.onEnd();
      },
      onCancel: () => {
        over();
        props.onCancel();
      },
    },
    watch: (sensor) => {
      stopped = sensor as DocumentListeners;
    },
  };
}
