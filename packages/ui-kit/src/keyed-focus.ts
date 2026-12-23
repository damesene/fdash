import { useState } from "react";

/**
 * Whether a key was pressed in an element since it took the focus or was last pressed with a
 * pointer (m6-accessibility item 4): the file list draws its cursor row on touch only then, as
 * its focus indicator for a keyboard attached to a phone or tablet. `:focus-visible` alone is not
 * enough: a list focused by the app on start matches it before any key.
 */
export function useKeyedFocus() {
  const [keyed, setKeyed] = useState(false);
  const off = () => setKeyed(false);
  return {
    props: {
      "data-keyed": keyed ? "" : undefined,
      onKeyDown: () => setKeyed(true),
      onBlur: off,
      onPointerDownCapture: off,
    },
  };
}
