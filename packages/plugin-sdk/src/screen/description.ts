import {
  SCREEN_LIMITS,
  SCREEN_ROOT,
  type ScreenElement,
  type ScreenElementOf,
  type ScreenMessage,
  type ScreenMessageType,
  type ScreenRow,
} from "@fdash-app/contracts";
import {
  type AtCell,
  type Describer,
  describe,
  type Handled,
  isPlaced,
  type Listener,
  type Part,
  type Parts,
} from "./part.ts";

/** What outlives the single drawing: how presses go, and what the user interface wants of tables. */
export interface Known
  extends Pick<Describer, "pressState" | "refusal" | "window" | "sort" | "sorter" | "nameOf" | "isClosing"> {
  /** What stands above everything: until it is over, or until the user puts it away. */
  readonly banners: readonly TopBanner[];
}

export interface TopBanner {
  readonly id: "failure" | "problem";
  readonly text: string;
  readonly onClose?: () => void;
}

type RowsInView = { readonly from: number; readonly rows: readonly ScreenRow[] };

/** One drawing of a view: its elements, the rows in view and who listens. */
export class Description implements Describer {
  readonly elements = new Map<string, ScreenElement>();
  readonly tables = new Map<string, RowsInView>();
  readonly #listeners = new Map<string, Listener>();
  readonly #known: Known;
  /** The ids of the parts that the author gave a key. */
  readonly #named = new Set<string>();
  /** What parts are for that stay when the details are of another record. */
  readonly #about = new Map<string, string>();
  /** The ids of the banners above everything, and of their buttons. */
  readonly #banners = new Set<string>();
  #depth = 0;
  #hasFooter = false;

  constructor(parts: Parts, known: Known) {
    this.#known = known;
    const children = this.children("", parts);
    this.add({ type: "screen", id: SCREEN_ROOT, children: [...this.#top(known.banners), ...children] });
  }

  /** The same drawing with something above it, for when a newer one could not be made. */
  static below(banner: TopBanner, drawing: Description): Description {
    const same = new Description([], { ...drawing.#known, banners: [banner] });
    const { children: top } = same.elements.get(SCREEN_ROOT) as ScreenElementOf<"screen">;
    const root = drawing.elements.get(SCREEN_ROOT) as ScreenElementOf<"screen">;
    const below = root.children.filter((id) => !drawing.#banners.has(id));
    for (const [id, element] of drawing.elements)
      if (!drawing.#banners.has(id)) same.elements.set(id, element);
    for (const id of drawing.#named) same.#named.add(id);
    for (const [id, about] of drawing.#about) same.#about.set(id, about);
    same.elements.set(SCREEN_ROOT, { ...root, children: [...top, ...below] });
    for (const [table, rows] of drawing.tables) same.tables.set(table, rows);
    for (const [key, listener] of drawing.#listeners) same.#listeners.set(key, listener);
    return same;
  }

  add(element: ScreenElement): void {
    if (this.elements.size >= SCREEN_LIMITS.elements)
      throw new Error(`A screen has at most ${SCREEN_LIMITS.elements} elements; show many things in a table`);
    const isKeyed = this.#named.has(element.id) && "value" in element;
    this.elements.set(element.id, isKeyed ? { ...element, keyed: true } : element);
  }

  nameOf(keys: string | number | readonly (string | number)[]): string {
    return this.#known.nameOf(keys);
  }

  children(id: string, parts: Parts, about?: string): string[] {
    this.#depth += 1;
    if (this.#depth > SCREEN_LIMITS.depth)
      throw new Error(`The parts of a screen lie at most ${SCREEN_LIMITS.depth} levels deep`);
    const ids: string[] = [];
    const place = (part: Part, name: string) => {
      if (part.type === "footer") this.#takeFooter(id);
      const child = id === "" ? name : `${id}.${name}`;
      if (this.elements.has(child)) throw new Error(`Two parts beside each other have the key '${part.key}'`);
      if (part.key !== undefined && !part[isPlaced]) this.#named.add(child);
      if (about !== undefined) this.#about.set(child, about);
      part[describe](child, this);
      ids.push(child);
    };
    for (const [index, part] of parts.entries()) {
      if (!part) continue;
      if (isPart(part)) place(part, nameOf(part, index));
      else for (const [at, one] of part.entries()) if (one) place(one, `${index}.${nameOf(one, at)}`);
    }
    this.#depth -= 1;
    return ids;
  }

  #takeFooter(inside: string): void {
    if (inside !== "") throw new Error("A footer stands in the screen itself, not inside another part");
    if (this.#hasFooter) throw new Error("A screen has one footer");
    this.#hasFooter = true;
  }

  listen<T extends ScreenMessageType>(id: string, type: T, listener: Listener<T>): void {
    // The key says the type, so it only ever gets messages of it.
    this.#listeners.set(`${type} ${id}`, listener as unknown as Listener);
  }

  pressState(label: string, id: string, row?: string, action?: string) {
    return this.#known.pressState(this.#identity("button", label, id, row), id, row, action);
  }

  refusal(label: string, value: string, id: string, row?: string, column?: string) {
    return this.#known.refusal(this.#identity("field", label, id, row), value, id, row, column);
  }

  isClosing(id: string): boolean {
    return this.#known.isClosing(id);
  }

  /** With another one of these an element is another element, although it stands at the same place. */
  identityOf(id: string): string | undefined {
    const element = this.elements.get(id);
    if (element === undefined) return undefined;
    if (element.type === "button") return this.#identity("button", element.label, id);
    return "value" in element ? this.#identity("field", element.label, id) : element.type;
  }

  #identity(type: string, label: string, id: string, row?: string): string {
    const about = this.#about.get(id) ?? "";
    return row !== undefined || this.#named.has(id) ? `${type}${about}` : `${type}${about} ${label}`;
  }

  /** Whether an element is there that is known by its label, which is another one than in the drawing before. */
  isRelabelled(id: string, before: Description | undefined): boolean {
    const [now, old] = [this.elements.get(id), before?.elements.get(id)];
    return now !== undefined && now.type === old?.type && this.identityOf(id) !== before?.identityOf(id);
  }

  window(id: string) {
    return this.#known.window(id);
  }

  sort(id: string) {
    return this.#known.sort(id);
  }

  sorter(id: string) {
    return this.#known.sorter(id);
  }

  rows(table: string, from: number, rows: readonly ScreenRow[]): void {
    this.tables.set(table, { from, rows });
  }

  /** Who wants to hear a message about an element; nobody when it is gone or disabled by now. */
  listenerOf(message: ScreenMessage & { readonly id: string }): ((atCell: AtCell) => Handled) | undefined {
    const listener = this.#listeners.get(`${message.type} ${message.id}`);
    const element = this.elements.get(message.id);
    const isOff = element !== undefined && "disabled" in element && element.disabled === true;
    return listener === undefined || isOff ? undefined : (atCell) => listener(message, atCell);
  }

  #top(banners: readonly TopBanner[]): string[] {
    return banners.map(({ id, text, onClose }) => {
      const button = `${id}.close`;
      this.#banners.add(id).add(button);
      const children = onClose === undefined ? {} : { children: [button] };
      this.add({ type: "banner", id, tone: "error", text, ...children });
      if (onClose !== undefined) {
        this.add({ type: "button", id: button, label: "Close" });
        this.listen(button, "press", onClose);
      }
      return id;
    });
  }
}

const isPart = (part: object): part is Part => !Array.isArray(part);

/** The place or the key; the colon keeps the two apart. */
const nameOf = ({ key }: Part, index: number) => (key === undefined ? String(index) : `:${key}`);
