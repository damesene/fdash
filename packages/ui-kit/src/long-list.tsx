import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface LongListProps {
  /** The accessible name of the list. */
  readonly label: string;
  /** How many items the list has. */
  readonly count: number;
  /** The content of the item at `index`; it may take any height. */
  readonly renderItem: (index: number) => ReactNode;
}

/** Items drawn or left out together. */
const BLOCK_ITEMS = 50;
/** How far outside the visible part blocks are drawn already, so scrolling and Tab find them there. */
const MARGIN = "600px 0px";

/**
 * A list of any length in a scrolling view (the body of a `Modal`) whose items have controls of their own and
 * heights of their own, which the `FileList` (a listbox of equal rows) cannot do. Only the blocks of items near
 * the visible part are drawn; the others are empty boxes as high as they were, or as the first block suggests.
 * Each item says its place and the length of the list (`aria-posinset`, `aria-setsize`), so a screen reader
 * counts the whole list. A block with the focus and the blocks beside it stay, wherever they are scrolled
 * to, so Tab never skips items not drawn yet, and the last block is always drawn: Shift+Tab from what follows the list reaches its end. The browser's page search finds only
 * what is drawn. The up and down arrow keys go to the same control of the item above or below.
 */
export function LongList({ label, count, renderItem }: LongListProps) {
  const list = useRef<HTMLDivElement>(null);
  /** Per block: drawn, or the height it had; a block that was never drawn is missing. */
  const [blocks, setBlocks] = useState<ReadonlyMap<number, "drawn" | number>>(() => new Map([[0, "drawn"]]));
  const [itemHeight, setItemHeight] = useState(0);
  const blockCount = Math.ceil(count / BLOCK_ITEMS);

  useLayoutEffect(() => {
    const first = list.current?.firstElementChild;
    if (first instanceof HTMLElement) setItemHeight(first.offsetHeight / Math.min(count, BLOCK_ITEMS));
  }, [count]);

  useEffect(() => {
    const element = list.current;
    if (element === null) return undefined;
    const places = new Map([...element.children].slice(0, blockCount).map((box, block) => [box, block]));
    const update = (entries: readonly IntersectionObserverEntry[]) =>
      setBlocks((current) => {
        const next = new Map(current);
        for (const { target, isIntersecting } of entries) {
          const block = places.get(target);
          if (block === undefined) continue;
          if (isIntersecting) next.set(block, "drawn");
          else if (next.get(block) === "drawn" && !nearFocus(target)) {
            next.set(block, (target as HTMLElement).offsetHeight);
          }
        }
        return next;
      });
    const observer = new IntersectionObserver(update, { root: scrollerOf(element), rootMargin: MARGIN });
    for (const box of places.keys()) observer.observe(box);
    return () => observer.disconnect();
  }, [blockCount]);

  const drawBeside = (block: number) =>
    setBlocks((current) => {
      const missing = [block - 1, block + 1].filter(
        (beside) => beside >= 0 && beside < blockCount && current.get(beside) !== "drawn",
      );
      return missing.length === 0
        ? current
        : new Map([...current, ...missing.map((beside) => [beside, "drawn"] as const)]);
    });

  return (
    // biome-ignore lint/a11y/useSemanticElements: its children are blocks of items, which an `ol` may not hold.
    <div ref={list} role="list" aria-label={label} onKeyDown={moveFocus}>
      {Array.from({ length: blockCount }, (_, block) => {
        const first = block * BLOCK_ITEMS;
        const size = Math.min(BLOCK_ITEMS, count - first);
        const state = block === blockCount - 1 ? "drawn" : (blocks.get(block) ?? size * itemHeight);
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: a block is its place in the list.
            key={block}
            role="presentation"
            {...(state === "drawn"
              ? {}
              : { className: "h-(--block-height)", style: { "--block-height": `${state}px` } })}
          >
            {state === "drawn"
              ? Array.from({ length: size }, (_item, at) => first + at).map((index) => (
                  // biome-ignore lint/a11y/useSemanticElements: an `li` belongs into a list, not into a block.
                  <div
                    key={index}
                    role="listitem"
                    aria-posinset={index + 1}
                    aria-setsize={count}
                    onFocus={() => drawBeside(block)}
                  >
                    {renderItem(index)}
                  </div>
                ))
              : null}
          </div>
        );
      })}
    </div>
  );
}

const CONTROLS = "button:not(:disabled), input:not(:disabled)";

/** The arrow keys move the focus between items, except in a field that uses them itself. */
function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  const { target, currentTarget: list } = event;
  if (step === 0 || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  if (!(target instanceof HTMLElement) || !target.matches("button, input[type=checkbox]")) return;
  const item = target.closest("[aria-posinset]");
  const place = Number(item?.getAttribute("aria-posinset"));
  const beside = list.querySelector(`[aria-posinset="${place + step}"]`);
  if (item === null || beside === null) return;
  const controls = [...beside.querySelectorAll<HTMLElement>(CONTROLS)];
  const at = [...item.querySelectorAll(CONTROLS)].indexOf(target);
  event.preventDefault();
  (controls[at] ?? controls.at(-1))?.focus();
}

/** Whether the focus is in a block or in one beside it. */
function nearFocus(block: Element): boolean {
  const focused = block.ownerDocument.activeElement;
  return [block, block.previousElementSibling, block.nextElementSibling].some(
    (each) => each?.contains(focused) === true,
  );
}

/** The element whose scrolling moves `element`; `null`: the page. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (parent !== null && !/auto|scroll/.test(getComputedStyle(parent).overflowY))
    parent = parent.parentElement;
  return parent;
}
