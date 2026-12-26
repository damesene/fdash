import { camel, GENERATED_HEADER, schemaName, typeName } from "./names.ts";
import { planTypesInUse, type TypeGroups } from "./plan-types.ts";
import type { FieldDef, Primitive, TypeDef, TypeRef } from "./wit-model.ts";

/**
 * zod schemas of the JSON form of every WIT type (ADR-0023): records are objects with camelCase
 * fields (an `option` field may be left out), enums camelCase strings, variants `{ tag, val? }`,
 * integers JSON numbers within their range (64-bit ones within the safe integers), `json` an
 * embedded JSON value, `option` elsewhere `null` for none.
 */

const INTEGER_RANGE: Readonly<Record<Exclude<Primitive, "bool" | "string" | "f64">, string>> = {
  u8: ".min(0).max(255)",
  u16: ".min(0).max(65535)",
  u32: ".min(0).max(4294967295)",
  u64: ".min(0)",
  s8: ".min(-128).max(127)",
  s16: ".min(-32768).max(32767)",
  s32: ".min(-2147483648).max(2147483647)",
  s64: "",
};

export function zodOf(type: TypeRef): string {
  switch (type.kind) {
    case "primitive":
      if (type.name === "bool") return "z.boolean()";
      if (type.name === "string") return "z.string()";
      if (type.name === "f64") return "z.number()";
      return `z.int()${INTEGER_RANGE[type.name]}`;
    case "list":
      return `z.array(${zodOf(type.element)})`;
    case "option":
      return `${zodOf(type.inner)}.nullable()`;
    case "named":
      return schemaName(type.name);
  }
}

/** A record field or a named parameter: `option` may be absent. */
function zodField(field: FieldDef): string {
  const schema = field.type.kind === "option" ? `${zodOf(field.type.inner)}.optional()` : zodOf(field.type);
  return `${camel(field.name)}: ${schema}`;
}

export function zodObject(fields: readonly FieldDef[]): string {
  return fields.length === 0
    ? "z.object({})"
    : `z.object({\n${fields.map((f) => `  ${zodField(f)},\n`).join("")}})`;
}

function schemaDeclaration(def: TypeDef): string {
  const body = def.body;
  const value = (() => {
    switch (body.kind) {
      case "json":
        return "z.json()";
      case "alias":
        return zodOf(body.target);
      case "record":
        return zodObject(body.fields);
      case "enum":
        return `z.enum([${body.cases.map((c) => `"${camel(c.name)}"`).join(", ")}])`;
      case "variant": {
        const options = body.cases.map((c) => {
          const val = c.type === null ? "" : `, val: ${zodOf(c.type)}`;
          return `  z.object({ tag: z.literal("${camel(c.name)}")${val} }),\n`;
        });
        return `z.discriminatedUnion("tag", [\n${options.join("")}])`;
      }
    }
  })();
  return `/** JSON form of {@link ${typeName(def.name)}}. */\nexport const ${schemaName(def.name)} = ${value};\n`;
}

const PLAN_SCHEMAS = "./plugin-runtime-plan-schemas.ts";

/** The schemas of a plan and of what it consists of. */
export function emitPlanSchemas({ plan }: TypeGroups): string {
  return [GENERATED_HEADER, 'import { z } from "zod";', "", ...plan.map(schemaDeclaration)].join("\n");
}

/** All other schemas; the module exports those of a plan too. */
export function emitSchemas(groups: TypeGroups): string {
  const used = planTypesInUse(groups).map(schemaName).sort();
  return [
    GENERATED_HEADER,
    'import { z } from "zod";',
    ...(used.length === 0 ? [] : [`import { ${used.join(", ")} } from "${PLAN_SCHEMAS}";`]),
    ...(groups.plan.length === 0 ? [] : ["", `export * from "${PLAN_SCHEMAS}";`]),
    "",
    ...groups.others.map(schemaDeclaration),
  ].join("\n");
}
