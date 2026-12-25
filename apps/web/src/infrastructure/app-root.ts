/** The element of the page the UI is drawn in. */
export function appRoot(): HTMLElement {
  const container = document.getElementById("root");
  if (container === null) throw new Error("Missing #root element");
  return container;
}
