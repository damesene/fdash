import type { ScreenElementOf, ScreenPicture, ScreenPictureShape, ScreenTone } from "@fdash-app/contracts";
import { button } from "./button.ts";
import { checkbox, numberField, select, textField } from "./fields.ts";
import { filter } from "./filter.ts";
import { ScreenChangedError } from "./handler-runs.ts";
import {
  DETAILS,
  describe,
  type Handled,
  isPlaced,
  keyed,
  keyOf,
  type Nothing,
  type Part,
  type PartOptions,
  type Parts,
} from "./part.ts";
import type { ScreenTask } from "./screen-tasks.ts";
import { table } from "./table.ts";
import { defined, flag } from "./wire.ts";

export interface TextOptions extends PartOptions {
  /** `quiet`: less important. `strong`: more. `status`: read out by a screen reader when it changes. */
  readonly style?: "quiet" | "strong" | "status" | undefined;
  readonly tone?: ScreenTone | undefined;
}

export interface BannerOptions extends PartOptions {
  /** `info` without it. */
  readonly tone?: ScreenTone | undefined;
  readonly actions?: Parts<Part<"button">> | undefined;
}

export interface SectionOptions extends PartOptions {
  /** Buttons at the title. */
  readonly actions?: Parts<Part<"button">> | undefined;
  /** The user can fold it; `true` begins folded, `"auto"` only where there is little room. */
  readonly collapsed?: boolean | "auto" | undefined;
}

export interface Card {
  /** Says which one it is, as `rowKey` does for a row. */
  readonly key: string | number;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly text?: string | undefined;
  readonly picture?: ScreenPicture | undefined;
  readonly selected?: boolean | undefined;
  /** Short ones, beside each other: "112 min". */
  readonly facts?: readonly string[] | undefined;
  /** A mark: "In the file". */
  readonly badge?: string | undefined;
  readonly onOpen: () => Handled;
}

export interface Details {
  /**
   * What the details are about: the `rowKey` of the row, or of all rows they are for together. With another key the parts are
   * new ones, so nothing typed for one record can get into another. Nothing that is edited there belongs into it, such as a name.
   */
  readonly key: string | number | readonly (string | number)[];
  readonly title: string;
  readonly parts: Parts;
  /** Small buttons at the title, such as "Previous" and "Next". They keep the focus when the details become others. */
  readonly actions?: Parts<Part<"button">> | undefined;
  /**
   * Where there is no room for both, the details cover the rest of the screen. `false` leaves them out there, so a screen that shows
   * the details of the row under the cursor sets it to `true` only when the user opens a row.
   */
  readonly open?: boolean | undefined;
  /** The user goes back to the rest of the screen. */
  readonly onClose: () => Handled;
}

export interface SplitOptions extends PartOptions {
  /** Stands where the details would be while there are none; without it the rest gets the room. */
  readonly empty?: string | undefined;
  /** How much of the width the details want; half of it without. */
  readonly share?: "less" | "more" | undefined;
}

export interface Fact {
  readonly name: string;
  readonly value: string;
  /** The value before, where it shows a change. */
  readonly was?: string | undefined;
  /** A remark on the value, such as where it is from. */
  readonly info?: string | undefined;
}

export interface Snippet {
  /** What is written. */
  readonly text: string;
  /** What stands on the button instead of the text. */
  readonly label?: string | undefined;
  readonly info?: string | undefined;
}

/** What may stand in a toolbar. */
export type ToolbarPart = Part<"button" | "filter" | "textField" | "select" | "checkbox" | "text" | "link">;

/** What may stand in a footer. */
export type FooterPart = Part<"button" | "text" | "progress" | "checkbox">;

type Disabled = PartOptions & { readonly disabled?: boolean | undefined };

/**
 * The elements of a screen. The order of what they take is always the same: the label or text, the value or content,
 * the handler, options.
 */
export const ui = {
  text: (text: string, options: TextOptions = {}): Part<"text"> =>
    plain("text", options, defined({ text, style: options.style, tone: options.tone })),

  /** Something the user should not miss. */
  banner: (text: string, options: BannerOptions = {}): Part<"banner"> => ({
    type: "banner",
    ...keyed(options),
    [describe]: (id, to) => {
      const children = options.actions && to.children(id, options.actions);
      to.add({ type: "banner", id, tone: options.tone ?? "info", text, ...defined({ children }) });
    },
  }),

  button,

  /** A page of the web (`https:`), opened outside of fdash. */
  link: (label: string, url: string, options: PartOptions = {}): Part<"link"> =>
    plain("link", options, { label, url }),

  textField,
  numberField,
  checkbox,
  select,
  filter,

  /** Parts that belong together, below a title. */
  section: (title: string, parts: Parts, options: SectionOptions = {}): Part<"section"> => ({
    type: "section",
    ...keyed(options),
    [describe]: (id, to) => {
      const { actions, collapsed } = options;
      const folds = { true: "yes", false: "no", auto: "auto", undefined: undefined } as const;
      const children = to.children(id, parts);
      const own = {
        actions: actions && to.children(`${id}.actions`, actions),
        collapsed: folds[`${collapsed}`],
      };
      to.add({ type: "section", id, title, children, ...defined(own) });
    },
  }),

  /** A bar of buttons and fields. What does not fit goes into a menu; the primary button always shows. */
  toolbar: (parts: Parts<ToolbarPart>, options: PartOptions = {}): Part<"toolbar"> => ({
    type: "toolbar",
    ...keyed(options),
    [describe]: (id, to) => to.add({ type: "toolbar", id, children: to.children(id, parts) }),
  }),

  /**
   * A list and the details of what was chosen in it. fdash shows them beside each other, or the details over the list where there
   * is little room; the plugin has nothing to do with that.
   */
  split: (
    main: Parts,
    details: Details | false | null | undefined,
    options: SplitOptions = {},
  ): Part<"split"> => ({
    type: "split",
    ...keyed(options),
    [describe]: (id, to) => {
      const { empty, share } = options;
      const own = { main: to.children(`${id}.main`, main), ...defined({ empty, share }) };
      if (!details) {
        to.add({ type: "split", id, ...own });
        return;
      }
      const { key, title, parts, actions, open = true, onClose } = details;
      const about = to.nameOf(key);
      const children = to.children(`${id}${DETAILS}${about}`, parts);
      const more = {
        actions: actions && to.children(`${id}.actions`, actions, about),
        open: flag(open),
      };
      to.add({ type: "split", id, ...own, details: { record: about, title, children, ...defined(more) } });
      to.listen(id, "dismiss", onClose);
    },
  }),

  /** The bar at the end of the screen, which stays in sight: how far one is, and the main button. Once, not inside another part. */
  footer: (parts: Parts<FooterPart>, options: PartOptions = {}): Part<"footer"> => ({
    type: "footer",
    ...keyed(options),
    [describe]: (id, to) => to.add({ type: "footer", id, children: to.children(id, parts) }),
  }),

  /** Stands in front of the screen as long as the view has it, so `onClose` has to take it away. */
  dialog: (
    title: string,
    parts: Parts,
    onClose: () => Handled,
    options: PartOptions = {},
  ): Part<"dialog"> => ({
    type: "dialog",
    ...keyed(options),
    [describe]: (id, to) => {
      const busy = to.isClosing(id) ? { busy: true as const } : {};
      to.add({ type: "dialog", id, title, children: to.children(id, parts), ...busy });
      to.listen(id, "dismiss", onClose);
    },
  }),

  /** How far a task is, with Cancel. It shows nothing once the task ended well, and the reason when it failed. */
  progress: (task: ScreenTask, options: PartOptions = {}): Part<"progress"> => ({
    type: "progress",
    ...keyed(options),
    [describe]: (id, to) => {
      const { title, status, isRunning, progress, error } = task;
      if (isRunning) {
        const far = defined({ done: progress.itemsDone, total: progress.itemsTotal });
        to.add({ type: "progress", id, label: title, ...far, cancellable: true });
        to.listen(id, "press", () => task.cancel());
      } else if (error === undefined) to.add({ type: "text", id, text: "" });
      else {
        const tone = status === "cancelled" ? "info" : status === "unknown" ? "warning" : "error";
        to.add({ type: "banner", id, tone, text: `${title}: ${error}` });
      }
    },
  }),

  table,

  /**
   * The parts of one step of a flow. Another `name` makes all of them new ones, although they stand at the same places:
   * a double-click on "Next" does not press the "Next" of the step after, and no text or error stays behind.
   */
  step: (name: string, parts: Parts): readonly (Part | Nothing)[] =>
    parts.flatMap((part, index) =>
      (isList(part) ? part : [part]).map((one, at) => {
        if (!one) return one;
        const named = one.key === undefined || one[isPlaced] ? undefined : `:${one.key}`;
        const place = isList(part) ? `${index}.${named ?? at}` : (named ?? index);
        return {
          ...one,
          key: `${name}/${place}`,
          ...(named === undefined ? { [isPlaced]: true as const } : {}),
        };
      }),
    ),

  /** Things to choose one of, each with more to say than a label. */
  cards: (
    label: string,
    cards: readonly Card[],
    options: Disabled & { readonly pictures?: ScreenPictureShape | undefined } = {},
  ): Part<"cards"> => ({
    type: "cards",
    ...keyed(options),
    [describe]: (id, to) => {
      const items = cards.map(({ key, title, subtitle, text, picture, selected, facts, badge }) => ({
        key: keyOf(key),
        title,
        ...defined({ subtitle, text, picture, selected: flag(selected), facts: facts?.slice(), badge }),
      }));
      to.add({
        type: "cards",
        id,
        label,
        items,
        ...defined({ disabled: flag(options.disabled), pictures: options.pictures }),
      });
      to.listen(id, "open", ({ row }) => {
        const card = cards.find(({ key }) => keyOf(key) === row);
        if (card === undefined) throw new ScreenChangedError();
        return card.onOpen();
      });
    },
  }),

  /** Names with their values, to read. */
  facts: (facts: readonly Fact[], options: PartOptions = {}): Part<"facts"> =>
    plain("facts", options, {
      items: facts.map(({ name, value, info, was }) => ({ name, value, ...defined({ info, was }) })),
    }),

  /** `alt` says what it shows to who does not see it; empty when a text beside it says so. */
  image: (
    picture: ScreenPicture,
    alt: string,
    options: PartOptions & {
      /** `line`: as high as a line of text, for a logo beside words. */
      readonly size?: "line" | "small" | "large" | undefined;
      readonly shape?: ScreenPictureShape | undefined;
    } = {},
  ): Part<"image"> =>
    plain("image", options, { picture, alt, ...defined({ size: options.size, shape: options.shape }) }),

  /** Texts to pick, written at the cursor of the field with `snippets` that had the focus last. */
  snippets: (label: string, snippets: readonly Snippet[], options: Disabled = {}): Part<"snippets"> =>
    plain("snippets", options, {
      label,
      items: snippets.map(({ text, label, info }) => ({ text, ...defined({ label, info }) })),
      ...defined({ disabled: flag(options.disabled) }),
    }),

  /** A picture from the plugin's folder `assets/`. */
  asset: (path: string, { dark }: { readonly dark?: string | undefined } = {}): ScreenPicture => ({
    from: "asset",
    path,
    ...defined({ dark }),
  }),
  /** A picture that a task stored for the user under `key`, as a `data:` URL. */
  stored: (key: string): ScreenPicture => ({ from: "kv", key }),
} as const;

const isList = (part: Part | Nothing | readonly (Part | Nothing)[]): part is readonly (Part | Nothing)[] =>
  Array.isArray(part);

type Silent = "text" | "facts" | "image" | "link" | "snippets";

/** A part that says something and hears nothing. */
function plain<T extends Silent>(
  type: T,
  options: PartOptions,
  element: Omit<ScreenElementOf<T>, "id" | "type">,
): Part<T> {
  const described = (id: string) => ({ type, id, ...element }) as unknown as ScreenElementOf<T>;
  return { type, ...keyed(options), [describe]: (id, to) => to.add(described(id)) };
}
