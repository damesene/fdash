const CONTROL =
  "button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex='0']";

/** Puts the focus into a view that is shown: where it was asked for, else on its first list, else on its first control. */
export function focusFirst(view: HTMLElement): void {
  const isReachable = (element: Element) => element.closest("[inert]") === null;
  const first = (selector: string) => [...view.querySelectorAll<HTMLElement>(selector)].find(isReachable);
  const element =
    first("[data-autofocus]") ?? first("[role=grid], [role=treegrid]") ?? first(CONTROL) ?? view;
  element.focus({ preventScroll: true });
}
