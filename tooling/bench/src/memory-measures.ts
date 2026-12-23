/**
 * The memory figures a run can hold. Linux and Windows count shared pages differently, so each has
 * its own names and a comparison never sets one against another (docs/benchmarks.md "Memory and
 * CPU"). The first one a run has is its main figure.
 */
export const MEMORY_MEASURES = [
  /** Linux: private pages plus this process's share of the shared ones. */
  { field: "pssKiB", metric: "pssMiB", label: "PSS" },
  /** Linux: every resident page, shared ones counted in each process. */
  { field: "rssKiB", metric: "rssMiB", label: "RSS" },
  /** Windows: resident pages no other process can use; shared pages (program files) not counted. */
  { field: "privateWorkingSetKiB", metric: "privateWorkingSetMiB", label: "private working set" },
  /** Windows: private memory the process has committed, resident or not. */
  { field: "privateBytesKiB", metric: "privateBytesMiB", label: "private bytes" },
] as const;

export type MemoryField = (typeof MEMORY_MEASURES)[number]["field"];

/** The figures one platform reports, in KiB. */
export type MemoryFigures = { readonly [Field in MemoryField]?: number | undefined };

/** Combines two sets of figures, such as a sum or a maximum; a figure only one has is kept. */
export function combineFigures(
  a: MemoryFigures,
  b: MemoryFigures,
  combine: (x: number, y: number) => number,
): MemoryFigures {
  const combined: Partial<Record<MemoryField, number>> = {};
  for (const { field } of MEMORY_MEASURES) {
    const x = a[field];
    const y = b[field];
    const value = x === undefined ? y : y === undefined ? x : combine(x, y);
    if (value !== undefined) combined[field] = value;
  }
  return combined;
}
