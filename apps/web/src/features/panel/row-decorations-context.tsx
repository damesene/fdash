import type { RowLeading } from "@fdash-app/ui-kit";
import type { Row } from "@fdash-app/web-core";
import { createContext, type ReactNode, useCallback, useContext, useState } from "react";

/** What the decoration of the row at an index is; `undefined`: its icon. */
type LeadingFor = (index: number) => RowLeading | undefined;

/** What a list hands the feature modules' row decorators (ADR-0031). */
export interface RowDecoratorsProps {
  readonly rows: readonly Row[];
  /** The blocks of rows in view (`COLUMN_BLOCK_ROWS` each). */
  readonly blocks: readonly number[];
  /** Where a decorator reports its decorations, by its module's place in the shell. */
  readonly report: (moduleIndex: number, leadingFor: LeadingFor | undefined) => void;
}

/**
 * The feature modules' row decorators (a visual in place of a row's icon, ADR-0031), as the shell
 * builds them: elements every file list renders with its rows (they draw nothing themselves).
 */
export type RowDecorations = (props: RowDecoratorsProps) => ReactNode;

const NONE: RowDecorations = () => null;

const RowDecorationsContext = createContext<RowDecorations>(NONE);

/** Gives every file list of the layout the modules' row decorators, built once by the shell. */
export function RowDecorationsProvider({
  decorations,
  children,
}: {
  readonly decorations: RowDecorations;
  readonly children: ReactNode;
}) {
  return <RowDecorationsContext value={decorations}>{children}</RowDecorationsContext>;
}

/**
 * A file list's row decorations: the decorators to render with the list, and the decoration of
 * the row at an index (the first module's that has one, in module order).
 */
export function useRowDecorations(rows: readonly Row[], blocks: readonly number[]) {
  const render = useContext(RowDecorationsContext);
  const [reported, setReported] = useState<readonly (LeadingFor | undefined)[]>([]);
  const report = useCallback((moduleIndex: number, leadingFor: LeadingFor | undefined) => {
    setReported((current) => {
      if (current[moduleIndex] === leadingFor) return current;
      const next = [...current];
      next[moduleIndex] = leadingFor;
      return next;
    });
  }, []);
  const leadingOf = useCallback(
    (index: number): RowLeading | undefined => {
      for (const leadingFor of reported) {
        const leading = leadingFor?.(index);
        if (leading !== undefined) return leading;
      }
      return undefined;
    },
    [reported],
  );
  return { decorators: render({ rows, blocks, report }), leadingOf };
}
