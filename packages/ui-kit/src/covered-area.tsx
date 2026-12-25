import { createContext, type ReactNode, useContext } from "react";
import { cn } from "./cn.ts";

const CoveredContext = createContext(false);

export interface CoveredAreaProps {
  /** A view over the whole window lies on it now. */
  readonly covered: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * A part of the window another view may cover (a viewer over the window): covered, nothing in it
 * takes the focus, clicks or keys, and its floating panels, which are portalled out of it, are not
 * drawn (`useCovered`). They keep their state and are back when it is uncovered.
 */
export function CoveredArea({ covered, className, children }: CoveredAreaProps) {
  return (
    <CoveredContext.Provider value={covered}>
      <div inert={covered} className={cn(className)}>
        {children}
      </div>
    </CoveredContext.Provider>
  );
}

/** Whether the part of the window around the calling component is covered. */
export function useCovered(): boolean {
  return useContext(CoveredContext);
}
