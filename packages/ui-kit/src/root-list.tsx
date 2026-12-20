export interface RootListItem {
  readonly id: string;
  readonly label: string;
  readonly writable: boolean;
}

export interface RootListProps {
  readonly roots: readonly RootListItem[];
  readonly onOpen: (id: string) => void;
}

/** The roots overview: one button per configured root. Props in, events out. */
export function RootList({ roots, onOpen }: RootListProps) {
  if (roots.length === 0) {
    return (
      <p className="fd-empty" role="status">
        No roots are configured.
      </p>
    );
  }
  return (
    <ul className="fd-root-list" aria-label="Roots">
      {roots.map((root) => (
        <li key={root.id}>
          <button type="button" onClick={() => onOpen(root.id)}>
            <span className="fd-root-label">{root.label}</span>
            {root.writable ? null : <span className="fd-badge">read-only</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
