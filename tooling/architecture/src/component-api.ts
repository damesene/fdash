import ts from "typescript";

/**
 * One prop naming convention across ui-kit (audit 2026-12-21, AGENTS.md "Component API"):
 *
 * - `label` is the accessible name (and the tooltip where there is one);
 * - `text` is the visible text where it differs from the accessible name;
 * - `id` is an item's id, handed back by `onSelect(id)` (or `onAction(…, id)`);
 * - `title` is only a visible heading that also names its region (a dialog's, a sheet's, a
 *   section's or a column's), listed below.
 *
 * The scan reads every exported interface and type alias of ui-kit and the inline prop types of
 * its exported functions, nested object types included, and reports a string field named `name`,
 * `title` or `key`, and any field named `commandId` (ui-kit knows no commands).
 */

/** String fields allowed by these names, `Type.field`, each with its reason. */
export const ALLOWED_FIELDS: Readonly<Record<string, string>> = {
  "DialogProps.title": "the dialog's visible heading, which names it",
  "ModalProps.title": "the visible heading of the dialog or sheet it becomes",
  "SheetProps.title": "the sheet's visible heading, which names it",
  "ViewerFrameProps.title": "the viewer's visible heading (the file name), which names its region",
  "JobsDrawerProps.title": "the jobs list's visible heading, which names its region",
  "JobsSection.title": "a group's visible heading, which names its list",
  "DataTableColumn.title": "the column's visible header",
  "InfoCardProps.title": "the card's visible heading, which names its region",
  "CardItem.title": "the card's visible heading, which names it",
  "DetailsPaneProps.title": "the visible heading of the details, which names their region",
  "FoldSectionProps.title": "the section's visible heading, which names its region",
  "RecordColumn.title": "the column's visible header",
  "SettingsFrameProps.title": "the name of the window, its visible heading where the list stands alone",
  "SettingsFramePage.title": "the page's visible heading",
  "SettingSectionProps.title": "the section's visible heading, which names its region",
  "FileListRow.name": "the file's name: data shown in the row, not a name of the control",
  "FunctionKey.key": 'the keyboard key shown on the button ("F5"), not an id',
  "RecordedKey.key": "the keyboard key recorded (`KeyboardEvent.key`), not an id",
};

/** Field names that need a reason when they hold a string, and why they are banned. */
const STRING_FIELDS: Readonly<Record<string, string>> = {
  name: "`name` as a string field: use `label` (accessible name) or `text` (visible text)",
  title: "`title` as a string field: use `label` (accessible name) or `text` (visible text)",
  key: "`key` as a string field: an item's id is `id`",
};

const COMMAND_ID = "`commandId`: ui-kit knows no commands; name the field `id`";

function isExported(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
  );
}

function isStringType(type: ts.TypeNode | undefined): boolean {
  if (type === undefined) return false;
  if (type.kind === ts.SyntaxKind.StringKeyword) return true;
  return ts.isUnionTypeNode(type) && type.types.some((member) => member.kind === ts.SyntaxKind.StringKeyword);
}

/** The property signatures of a declaration, nested object types included. */
function properties(node: ts.Node): ts.PropertySignature[] {
  const found: ts.PropertySignature[] = [];
  const visit = (child: ts.Node) => {
    if (ts.isPropertySignature(child)) found.push(child);
    ts.forEachChild(child, visit);
  };
  ts.forEachChild(node, visit);
  return found;
}

/** The exported declarations whose fields are component API, with the name they are listed by. */
function declarations(file: ts.SourceFile): { owner: string; node: ts.Node }[] {
  const found: { owner: string; node: ts.Node }[] = [];
  for (const statement of file.statements) {
    if (!isExported(statement)) continue;
    if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      found.push({ owner: statement.name.text, node: statement });
    } else if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      for (const parameter of statement.parameters) {
        if (parameter.type !== undefined) found.push({ owner: statement.name.text, node: parameter.type });
      }
    }
  }
  return found;
}

/** `file:line: Type.field: why` for each field that breaks the convention. */
export function componentApiViolations(fileName: string, source: string): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];
  for (const { owner, node } of declarations(file)) {
    for (const property of properties(node)) {
      if (!ts.isIdentifier(property.name)) continue;
      const field = property.name.text;
      const allowed = Object.hasOwn(ALLOWED_FIELDS, `${owner}.${field}`);
      const reason =
        field === "commandId"
          ? COMMAND_ID
          : isStringType(property.type) && !allowed
            ? STRING_FIELDS[field]
            : undefined;
      if (reason === undefined) continue;
      const line = file.getLineAndCharacterOfPosition(property.getStart(file)).line + 1;
      violations.push(`${fileName}:${line}: ${owner}.${field}: ${reason}`);
    }
  }
  return violations;
}
