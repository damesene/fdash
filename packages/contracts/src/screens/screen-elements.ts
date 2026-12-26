import { z } from "zod";
import { SCREEN_LIMITS } from "./screen-limits.ts";

/**
 * The elements of a described screen (ADR-0050): what a plugin says, never how it looks. A screen is a flat list of
 * elements; an element with others inside names them by id. So nothing here calls itself, an update names just the
 * elements that changed, and every language can keep a screen as a map.
 *
 * What fdash receives may gain optional fields and new elements within a line of the plugin API; a reader draws an
 * element it does not know as nothing (`ScreenElementSchema` is only for the known ones).
 */
export const ScreenElementIdSchema = z.string().min(1).max(1_000);

const Label = z.string().max(SCREEN_LIMITS.label);
const Text = z.string().max(SCREEN_LIMITS.text);
const Ids = z.array(ScreenElementIdSchema).max(SCREEN_LIMITS.items);
/** Rows, options and items are known by keys the plugin gives, never by their place. */
const Key = z.string().max(SCREEN_LIMITS.key);
const Off = z.literal(true).optional();
const Suggestions = z.array(Label).max(SCREEN_LIMITS.items);

/** The id of the element that holds the whole screen. */
export const SCREEN_ROOT = "root";

/**
 * What something means. Whoever draws it gives each tone a sign of its own beside the colour, as not everybody sees colours.
 * `quiet`: it needs nobody.
 */
export const ScreenToneSchema = z.enum(["info", "success", "warning", "error", "quiet"]);
/** The room pictures get: it is kept while one loads, and a sign stands in it when there is none. */
export const ScreenPictureShapeSchema = z.enum(["portrait", "square", "landscape"]);
export const ScreenButtonStyleSchema = z.enum(["primary", "danger"]);

/** A picture: a file of the plugin's folder `assets/`, or one a task of the plugin stored for the user as a `data:` URL. */
export const ScreenPictureSchema = z.discriminatedUnion("from", [
  z.object({
    from: z.literal("asset"),
    path: z.string().min(1).max(300),
    /** The file for the dark theme, such as a logo in light letters; without it `path` is for both. */
    dark: z.string().min(1).max(300).optional(),
  }),
  z.object({ from: z.literal("kv"), key: z.string().min(1).max(256) }),
]);

/** What all fields have. */
/** The author named it, so it is the same one with another label; without this another label makes it another field. */
const Keyed = z.literal(true).optional();

const field = {
  id: ScreenElementIdSchema,
  label: Label,
  keyed: Keyed,
  /** A line below the field; `error` takes its place. */
  info: Label.optional(),
  error: Label.optional(),
  /** What was typed last does not count: `value` is what does, and the text of the user stays in the field. */
  refused: Off,
  disabled: Off,
};

const button = {
  id: ScreenElementIdSchema,
  label: Label,
  style: ScreenButtonStyleSchema.optional(),
  /** What a screen reader says and a tooltip shows, where the label is only a sign. */
  name: Label.optional(),
  disabled: Off,
  /** The user is asked this before the press counts. */
  confirm: Label.optional(),
  /** Its handler is at work: it keeps its place and takes no press. */
  busy: Off,
  /** Its last press failed; shown at the button until the next one. */
  error: Text.optional(),
  /** Seldom wanted: it stands in the menu of its toolbar, also where there is room. */
  rare: Off,
};

export const ScreenCellSchema = z.object({
  text: Label,
  /** A second line. */
  info: Label.optional(),
  tone: ScreenToneSchema.optional(),
  error: Label.optional(),
  /** The value before, where the cell shows a change; read out as "was ...". */
  was: Label.optional(),
  /** As for a field: the text typed into the cell stays there, `text` is what counts. */
  refused: Off,
  /** It cannot be edited, though its column can. */
  readOnly: Off,
});

export const ScreenRowSchema = z.object({
  key: Key,
  /** One for each column; a text alone is short for `{ text }`. */
  cells: z.array(z.union([Label, ScreenCellSchema])).max(SCREEN_LIMITS.columns),
  picture: ScreenPictureSchema.optional(),
  /**
   * It names the group of the rows after it, up to the next one: its first cell takes the whole width, with `info` at the
   * end. It is as high as all rows. fdash may keep it in sight while its rows scroll.
   */
  heading: Off,
  /** Absent: this row cannot be selected. `some`: of a group, some of its rows are. */
  selected: z.union([z.boolean(), z.literal("some")]).optional(),
  /** Below a row of a smaller level, as in a tree. */
  level: z.int().min(0).max(8).optional(),
  /** Absent: nothing can be folded into this row. */
  collapsed: z.boolean().optional(),
  /** The row opens (Enter, a double-click, a tap). */
  opens: z.literal(true).optional(),
  actions: z
    .array(z.object({ ...button, id: Key }))
    .max(12)
    .optional(),
});

export const ScreenColumnSchema = z.object({
  /** Names the column in messages; a column by the same title in another place is the same one. */
  key: Key,
  title: Label,
  /**
   * `number`: an edited cell takes only a number from `min` to `max`, or nothing unless `required`. `path`: what does not fit is
   * left out in the middle, because the end tells paths apart.
   */
  kind: z.enum(["number", "path"]).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  required: Off,
  editable: z.literal(true).optional(),
  /** Values the user may take while a cell is edited; any other one counts too. */
  suggestions: Suggestions.optional(),
  sortable: z.literal(true).optional(),
  /** `fit`: no wider than what it shows. `wide`: it gets most of the room. */
  width: z.enum(["fit", "wide"]).optional(),
  /** In a narrow tab the value stands on the second line of the first column, or is left out. */
  narrow: z.enum(["below", "hide"]).optional(),
});

/** Which column the rows are sorted by; the plugin sorts them. */
export const ScreenSortSchema = z.object({ column: Key, descending: z.boolean() });

export const ScreenElementSchema = z.discriminatedUnion("type", [
  /** The whole screen, always {@link SCREEN_ROOT}. */
  z.object({ type: z.literal("screen"), id: ScreenElementIdSchema, children: Ids }),
  /** Parts that belong together, with a title; `collapsed` (it begins folded or not) lets the user fold it. */
  z.object({
    type: z.literal("section"),
    id: ScreenElementIdSchema,
    title: Label,
    children: Ids,
    /** Buttons at the title. */
    actions: Ids.optional(),
    /** Absent: always open. `auto`: open where there is room for it. */
    collapsed: z.enum(["yes", "no", "auto"]).optional(),
  }),
  /**
   * What the screen is about, and the details of what was chosen in it. fdash decides by the width of the tab: beside each
   * other, each scrolling by itself; or `details` over `main` while it is `open`, with its title and a way back (`dismiss`).
   */
  z.object({
    type: z.literal("split"),
    id: ScreenElementIdSchema,
    main: Ids,
    /** Absent: nothing is chosen. */
    details: z
      .object({
        /** Names the record or records they are of: another one is never called the same in one session. */
        record: ScreenElementIdSchema,
        title: Label,
        children: Ids,
        /** Buttons at the title. */
        actions: Ids.optional(),
        open: z.literal(true).optional(),
      })
      .optional(),
    /** Stands where the details would be while there are none; without it `main` gets the room. */
    empty: Text.optional(),
    /** How much of the width the details want; half of it without. */
    share: z.enum(["less", "more"]).optional(),
  }),
  /** The bar at the end of the screen, always in sight; a direct child of the screen, at most one. */
  z.object({ type: z.literal("footer"), id: ScreenElementIdSchema, children: Ids }),
  /** One bar of texts, fields and buttons. What does not fit goes into a menu; a primary button never does. */
  z.object({ type: z.literal("toolbar"), id: ScreenElementIdSchema, children: Ids }),
  /** In front of the screen as long as it is described. */
  z.object({
    type: z.literal("dialog"),
    id: ScreenElementIdSchema,
    title: Label,
    children: Ids,
    /** The user closed it and the plugin still works on that: it stays closed until this is over. */
    busy: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal("text"),
    id: ScreenElementIdSchema,
    text: Text,
    /** `status` is read out by a screen reader when it changes. */
    style: z.enum(["quiet", "strong", "status"]).optional(),
    tone: ScreenToneSchema.optional(),
  }),
  /** Something the user should not miss; `children` are buttons. */
  z.object({
    type: z.literal("banner"),
    id: ScreenElementIdSchema,
    tone: ScreenToneSchema,
    text: Text,
    children: Ids.optional(),
  }),
  z.object({
    type: z.literal("progress"),
    id: ScreenElementIdSchema,
    label: Label,
    /** Absent: nobody knows how far it is. */
    done: z.int().nonnegative().optional(),
    total: z.int().nonnegative().optional(),
    cancellable: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal("button"),
    ...button,
    /** Keys that press it from anywhere in the screen, by what they mean: fdash knows those of the system. */
    shortcut: z.enum(["undo", "redo", "done"]).optional(),
  }),
  /** A page of the web, opened outside of fdash. */
  z.object({
    type: z.literal("link"),
    id: ScreenElementIdSchema,
    label: Label,
    url: z
      .string()
      .regex(/^https:\/\//)
      .max(2_000),
  }),
  z.object({
    type: z.literal("textField"),
    ...field,
    value: Text,
    /** It stands for several things with different values: `value` is empty, and the field says so until something is typed. */
    mixed: z.literal(true).optional(),
    placeholder: Label.optional(),
    /** Values the user may take; any other one counts too. */
    suggestions: Suggestions.optional(),
    /** The text may have several lines, and the field grows with it. */
    multiline: z.literal(true).optional(),
    /** `code`: no help with spelling, letters of one width. `number`: only a number from `min` to `max` is told, or an empty text unless `required`. */
    kind: z.enum(["code", "number", "search"]).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    required: Off,
    maxLength: z.int().positive().max(SCREEN_LIMITS.text).optional(),
    /** The plugin wants to hear of Enter; otherwise Enter presses the primary button of the same part. */
    submits: z.literal(true).optional(),
    /** It gets the focus when it appears. */
    autoFocus: z.literal(true).optional(),
    /** `snippets` write into it, each between these two texts. */
    snippets: z.object({ before: Label, after: Label }).optional(),
  }),
  z.object({ type: z.literal("checkbox"), ...field, value: z.boolean() }),
  z.object({
    type: z.literal("select"),
    ...field,
    /** The key of an option; one that no option has shows nothing chosen. */
    value: Key,
    options: z.array(z.object({ key: Key, label: Label })).max(SCREEN_LIMITS.items),
  }),
  /** One of a few choices that all show, with how much there is of each. */
  z.object({
    type: z.literal("filter"),
    id: ScreenElementIdSchema,
    label: Label,
    keyed: Keyed,
    value: Key,
    options: z
      .array(
        z.object({
          key: Key,
          label: Label,
          count: z.int().nonnegative().optional(),
          tone: ScreenToneSchema.optional(),
        }),
      )
      .min(1)
      .max(SCREEN_LIMITS.choices),
    disabled: Off,
  }),
  z.object({
    type: z.literal("table"),
    id: ScreenElementIdSchema,
    label: Label,
    columns: z.array(ScreenColumnSchema).min(1).max(SCREEN_LIMITS.columns),
    /** All rows there are. They come with `ScreenUpdate.rows`, as many as the user interface asked for. */
    rowCount: z.int().nonnegative().max(SCREEN_LIMITS.rowCount),
    /** Rows are selected as in a file list, without tick boxes: the selection is what the next command is for. */
    selection: z.literal("rows").optional(),
    /** Buttons for the selected rows, in the menu of the rows. */
    menu: Ids.optional(),
    sort: ScreenSortSchema.optional(),
    /** Shown in place of the rows when there are none; `children` are buttons. */
    empty: z
      .union([Text, z.object({ title: Label, text: Text.optional(), children: Ids.optional() })])
      .optional(),
    /** The room for the pictures of the rows; without it a row has one only when it names it. */
    pictures: ScreenPictureShapeSchema.optional(),
    /**
     * The row the plugin puts the cursor on, and its place, as it may not be described. It counts when it becomes another
     * one; after that the user moves the cursor.
     */
    cursor: z.object({ row: Key, at: z.int().nonnegative() }).optional(),
    /** The plugin wants to hear which row has the cursor. */
    followsCursor: z.literal(true).optional(),
  }),
  /** Things to choose one of, each with more to say than a label. */
  z.object({
    type: z.literal("cards"),
    id: ScreenElementIdSchema,
    label: Label,
    items: z
      .array(
        z.object({
          key: Key,
          title: Label,
          subtitle: Label.optional(),
          text: Text.optional(),
          picture: ScreenPictureSchema.optional(),
          selected: z.literal(true).optional(),
          /** Short ones, beside each other: "112 min". */
          facts: z.array(Label).max(12).optional(),
          /** A mark: "In the file". */
          badge: Label.optional(),
        }),
      )
      .max(SCREEN_LIMITS.items),
    pictures: ScreenPictureShapeSchema.optional(),
    disabled: Off,
  }),
  /** Names with values, to read. */
  z.object({
    type: z.literal("facts"),
    id: ScreenElementIdSchema,
    items: z
      .array(z.object({ name: Label, value: Text, info: Label.optional(), was: Text.optional() }))
      .max(SCREEN_LIMITS.items),
  }),
  z.object({
    type: z.literal("image"),
    id: ScreenElementIdSchema,
    picture: ScreenPictureSchema,
    /** What it shows, for who does not see it; empty when a text beside it says it. */
    alt: Label,
    /** `line`: as high as a line of text, for a logo beside words. */
    size: z.enum(["line", "small", "large"]).optional(),
    shape: ScreenPictureShapeSchema.optional(),
  }),
  /** Texts the user can write into a field that takes them, at its cursor. A `label` stands on the button instead of the text. */
  z.object({
    type: z.literal("snippets"),
    id: ScreenElementIdSchema,
    label: Label,
    items: z
      .array(z.object({ text: Label, label: Label.optional(), info: Label.optional() }))
      .max(SCREEN_LIMITS.items),
    disabled: Off,
  }),
]);

export type ScreenTone = z.infer<typeof ScreenToneSchema>;
export type ScreenPictureShape = z.infer<typeof ScreenPictureShapeSchema>;
export type ScreenPicture = z.infer<typeof ScreenPictureSchema>;
export type ScreenCell = z.infer<typeof ScreenCellSchema>;
export type ScreenRow = z.infer<typeof ScreenRowSchema>;
export type ScreenColumn = z.infer<typeof ScreenColumnSchema>;
export type ScreenSort = z.infer<typeof ScreenSortSchema>;
export type ScreenElement = z.infer<typeof ScreenElementSchema>;
export type ScreenElementType = ScreenElement["type"];
export type ScreenElementOf<T extends ScreenElementType> = Extract<ScreenElement, { type: T }>;
