import type { PanelIndex } from "@fdash-app/web-core";
import { useCallback, useEffect, useState } from "react";

type Pair<T> = readonly [T, T];

const bump = (tokens: Pair<number>, panel: PanelIndex): Pair<number> =>
  panel === 0 ? [tokens[0] + 1, tokens[1]] : [tokens[0], tokens[1] + 1];

/**
 * Signals from the shell to each panel: a token that changes when its list should take focus or
 * its path bar should open the text field, and the message its status line shows. The active
 * panel's list takes focus whenever the active panel changes.
 */
export function usePanelSignals(activePanel: PanelIndex) {
  const [focusTokens, setFocusTokens] = useState<Pair<number>>([0, 0]);
  const [editTokens, setEditTokens] = useState<Pair<number>>([0, 0]);
  const [messages, setMessages] = useState<Pair<string | null>>([null, null]);

  useEffect(() => {
    setFocusTokens((tokens) => bump(tokens, activePanel));
  }, [activePanel]);

  const focusList = useCallback((panel: PanelIndex) => setFocusTokens((tokens) => bump(tokens, panel)), []);
  const editPath = useCallback((panel: PanelIndex) => setEditTokens((tokens) => bump(tokens, panel)), []);
  const setMessage = useCallback(
    (panel: PanelIndex, message: string | null) =>
      setMessages((current) => (panel === 0 ? [message, current[1]] : [current[0], message])),
    [],
  );
  const clearMessages = useCallback(() => setMessages([null, null]), []);

  return { focusTokens, editTokens, messages, focusList, editPath, setMessage, clearMessages };
}
