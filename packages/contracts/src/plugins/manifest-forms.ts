import { z } from "zod";

/**
 * The JSON Schema subset of plugin forms and settings (brief 8.6): an object of string, number,
 * integer, boolean, enum and array-of-strings fields, rendered by core components. Plugins may
 * generate it from zod. Anything else (nested objects, `$ref`, conditionals) is refused, so every
 * declared form can be rendered and validated by the core.
 */

const FieldCommon = {
  title: z.string().min(1).optional(),
  description: z.string().optional(),
};

const StringFieldSchema = z.strictObject({
  type: z.literal("string"),
  ...FieldCommon,
  default: z.string().optional(),
  /** A choice of fixed values (shown as a select). */
  enum: z.array(z.string()).min(1).optional(),
  /**
   * The text shown for each `enum` value, in the same order (a value without one shows as it is),
   * so a stored value can stay a stable name (`medium`) while the form says "Medium".
   */
  enumTitles: z.array(z.string().min(1)).optional(),
  minLength: z.int().nonnegative().optional(),
  maxLength: z.int().positive().optional(),
  /** Settings only: stored, never sent back to the browser after saving (brief 8.8). */
  secret: z.boolean().optional(),
});

const NumberFieldSchema = z.strictObject({
  type: z.enum(["number", "integer"]),
  ...FieldCommon,
  default: z.number().optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
});

const BooleanFieldSchema = z.strictObject({
  type: z.literal("boolean"),
  ...FieldCommon,
  default: z.boolean().optional(),
});

const StringListFieldSchema = z.strictObject({
  type: z.literal("array"),
  ...FieldCommon,
  items: z.strictObject({ type: z.literal("string"), enum: z.array(z.string()).min(1).optional() }),
  default: z.array(z.string()).optional(),
});

const FormFieldSchema = z.discriminatedUnion("type", [
  StringFieldSchema,
  NumberFieldSchema,
  BooleanFieldSchema,
  StringListFieldSchema,
]);

/** Field names are identifiers, so they work as keys in every language and in form state. */
const FieldNameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/);

export const FormSchemaSchema = z.strictObject({
  type: z.literal("object"),
  title: z.string().min(1).optional(),
  properties: z.record(FieldNameSchema, FormFieldSchema),
  required: z.array(FieldNameSchema).optional(),
});

export type FormSchema = z.output<typeof FormSchemaSchema>;
