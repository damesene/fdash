import { createContext, type ReactNode, type Ref, useCallback, useContext, useState } from "react";
import { useBrowserMenuGuard } from "./browser-menu-guard.ts";
import { cn } from "./cn.ts";
import type { Density } from "./density.ts";
import { DragCursorContext, useDragCursorState } from "./drag-cursor.ts";
import { HeldEnterContext, useHeldEnterWatch } from "./held-enter.ts";
import { usePressMarks } from "./press-marks.ts";

/** How the user points: a mouse (compact desktop) or a finger (44 px targets). Brief 11.3. */
export type InputDensity = "fine" | "coarse";
/** Colour theme; "system" follows the operating system (`prefers-color-scheme`). */
export type ThemeChoice = "light" | "dark" | "system";

interface UiRootContext {
  readonly input: InputDensity;
  readonly density: Density;
  readonly theme: ThemeChoice;
  /** Where dialogs, sheets and menus are portalled, so they inherit the density and theme. */
  readonly container: HTMLElement | null;
}

const Context = createContext<UiRootContext>({
  input: "fine",
  density: "compact",
  theme: "system",
  container: null,
});

export interface UiRootProps {
  readonly input: InputDensity;
  readonly theme: ThemeChoice;
  /** Room the touch UI takes (coarse input only; fine input is always the compact desktop). */
  readonly density?: Density;
  readonly className?: string;
  readonly children: ReactNode;
  /** The root element, for example to measure the available width (layout policy, brief 11.3). */
  readonly ref?: Ref<HTMLDivElement>;
}

/**
 * The root of the UI: sets `data-input`, `data-density` and `data-theme`, which switch the size and
 * colour tokens of `theme.css`, and hosts the portals of overlays so they get the same tokens.
 * Keeps the browser's own context menu away where fdash's right button works (`browser-menu-guard.ts`)
 * and marks the pressed control for its press veil (`press-marks.ts`), and tells a held Enter from new presses for the dialogs (`held-enter.ts`). While a drag shows a cursor
 * (`useDragCursor`) it holds `data-drag-cursor`, which gives the whole app that cursor, controls
 * with their own cursor and overlays included.
 */
export function UiRoot({ input, theme, density = "compact", className, children, ref }: UiRootProps) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const setRef = useCallback(
    (element: HTMLDivElement | null) => {
      setContainer(element);
      if (typeof ref === "function") return ref(element);
      if (ref !== null && ref !== undefined) ref.current = element;
      return undefined;
    },
    [ref],
  );
  useBrowserMenuGuard(container?.ownerDocument);
  usePressMarks(container?.ownerDocument);
  const isHeldEnter = useHeldEnterWatch(container?.ownerDocument);
  const dragCursor = useDragCursorState();
  return (
    <div
      ref={setRef}
      data-testid="ui-root"
      data-input={input}
      data-density={density}
      {...(theme === "system" ? {} : { "data-theme": theme })}
      {...(dragCursor.shown === null ? {} : { "data-drag-cursor": dragCursor.shown })}
      className={cn(
        "h-full w-full overflow-hidden bg-surface font-sans text-fg",
        // A drag's cursor wins over every element's own (a button's pointer, a text field's caret).
        "data-[drag-cursor=grabbing]:cursor-grabbing data-[drag-cursor=grabbing]:**:cursor-grabbing!",
        "data-[drag-cursor=copy]:cursor-copy data-[drag-cursor=copy]:**:cursor-copy!",
        className,
      )}
    >
      <DragCursorContext.Provider value={dragCursor.set}>
        <HeldEnterContext.Provider value={isHeldEnter}>
          <Context.Provider value={{ input, density, theme, container }}>{children}</Context.Provider>
        </HeldEnterContext.Provider>
      </DragCursorContext.Provider>
    </div>
  );
}

/** The input density of the nearest `UiRoot` ("fine" without one). */
export function useInputDensity(): InputDensity {
  return useContext(Context).input;
}

/** The density of the nearest `UiRoot` ("compact" without one). */
export function useDensity(): Density {
  return useContext(Context).density;
}

/** The theme of the nearest `UiRoot` ("system" without one). */
export function useTheme(): ThemeChoice {
  return useContext(Context).theme;
}

/** The element overlays are portalled into (`null` without a `UiRoot`: the document body). */
export function usePortalContainer(): HTMLElement | null {
  return useContext(Context).container;
}
