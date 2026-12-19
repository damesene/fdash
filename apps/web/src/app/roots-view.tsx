import { RootList, StatusMessage } from "@fdash/ui-kit";
import type { CoreClientError } from "@fdash/web-core";
import { useQuery } from "@tanstack/react-query";
import { useCoreClient } from "./core-client-context.tsx";

/** Roots overview (M0 thin slice): UI → CoreClient → HTTP → ListRoots → RootRegistry. */
export function RootsView() {
  const client = useCoreClient();
  const roots = useQuery({
    queryKey: ["roots"],
    queryFn: async () => {
      const result = await client.listRoots();
      if (!result.ok) throw new CoreCallError(result.error);
      return result.value.roots;
    },
  });

  if (roots.isPending) {
    return <StatusMessage tone="info" title="Loading roots…" />;
  }
  if (roots.isError) {
    return <StatusMessage tone="error" title="Cannot load roots" detail={roots.error.message} />;
  }
  return (
    <RootList
      roots={roots.data.map((root) => ({
        id: root.path.rootId,
        label: root.label,
        writable: root.capabilities.writable,
      }))}
      onOpen={() => undefined}
    />
  );
}

class CoreCallError extends Error {
  readonly error: CoreClientError;

  constructor(error: CoreClientError) {
    super(error.message);
    this.error = error;
  }
}
