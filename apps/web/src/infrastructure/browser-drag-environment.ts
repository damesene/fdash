import type {
  DragEnvironment,
  DragKeyListener,
  FileDragListener,
} from "../features/drag/drag-environment.ts";
import { readDropped } from "./dropped-items-reader.ts";

/** Dragging in the browser: `elementFromPoint`, key events and the HTML drag and drop events. */
export const browserDragEnvironment: DragEnvironment = {
  elementAt: (x, y) => document.elementFromPoint(x, y),
  watchKeys,
  watchFileDrags,
};

function watchKeys(listener: DragKeyListener): () => void {
  const key = (down: boolean) => (event: KeyboardEvent) => {
    if (event.key === "Shift") listener.shift(down);
    if (event.key === "Control") listener.ctrl(down);
    if (down && event.key === "Escape") {
      // The drag takes Escape: it must not also run a command bound to it or close something.
      event.preventDefault();
      event.stopPropagation();
      listener.escape();
    }
  };
  const down = key(true);
  const up = key(false);
  const pointer = (event: PointerEvent) => listener.shift(event.shiftKey);
  window.addEventListener("keydown", down, true);
  window.addEventListener("keyup", up, true);
  window.addEventListener("pointermove", pointer, true);
  return () => {
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keyup", up, true);
    window.removeEventListener("pointermove", pointer, true);
  };
}

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;

function watchFileDrags(listener: FileDragListener): () => void {
  const element = document.documentElement;
  const over = (event: DragEvent) => {
    if (!carriesFiles(event) || event.dataTransfer === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = listener.over(event.clientX, event.clientY) ? "copy" : "none";
  };
  const leave = (event: DragEvent) => {
    // Leaving a child for another child of the element is no leave.
    if (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return;
    listener.leave();
  };
  const drop = (event: DragEvent) => {
    if (!carriesFiles(event) || event.dataTransfer === null) return;
    event.preventDefault();
    // The items are only readable during the event: take their entries now, read them later.
    listener.drop(event.clientX, event.clientY, readDropped(event.dataTransfer));
  };
  element.addEventListener("dragenter", over);
  element.addEventListener("dragover", over);
  element.addEventListener("dragleave", leave);
  element.addEventListener("drop", drop);
  return () => {
    element.removeEventListener("dragenter", over);
    element.removeEventListener("dragover", over);
    element.removeEventListener("dragleave", leave);
    element.removeEventListener("drop", drop);
  };
}
