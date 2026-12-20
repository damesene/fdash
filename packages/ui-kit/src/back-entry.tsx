import { createContext, type ReactNode, useContext, useEffect, useRef } from "react";

/** Adds an entry the environment's Back uses first; returns a function that removes it. */
export type AddBackEntry = (onBack: () => void) => () => void;

const BackEntryContext = createContext<AddBackEntry | null>(null);

/**
 * Lets the dialogs, sheets and menus inside close on the environment's Back (a phone's system
 * back, the browser's Back button) before Back does anything else. Without it they ignore Back.
 */
export function BackEntryProvider({
  addBackEntry,
  children,
}: {
  readonly addBackEntry: AddBackEntry;
  readonly children: ReactNode;
}) {
  return <BackEntryContext.Provider value={addBackEntry}>{children}</BackEntryContext.Provider>;
}

/** While the calling component is mounted, Back runs `onBack` (once) instead of navigating. */
export function useBackEntry(onBack: () => void): void {
  const add = useContext(BackEntryContext);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  useEffect(() => add?.(() => onBackRef.current()), [add]);
}
