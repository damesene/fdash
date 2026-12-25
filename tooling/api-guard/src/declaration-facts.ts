import ts from "typescript";

/**
 * The exported types of a TypeScript file without comments: a text for each member of an interface that has functions
 * (`HostKv.get`), so a new one is an addition, and one for every other type as a whole.
 */
export function declarationFacts(file: string, source: string): Record<string, string> {
  const facts: Record<string, string> = {};
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const printer = ts.createPrinter({ removeComments: true });
  const print = (node: ts.Node) =>
    printer.printNode(ts.EmitHint.Unspecified, node, parsed).replace(/\s+/g, " ").replace(/;$/, "");
  for (const statement of parsed.statements) {
    if (!ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)) continue;
    const name = `js ${statement.name.text}`;
    if (ts.isInterfaceDeclaration(statement) && isService(statement))
      for (const member of statement.members)
        facts[`${name}.${member.name?.getText(parsed) ?? ""}`] = print(member);
    else facts[name] = print(statement).replace(/^export /, "");
  }
  return facts;
}

/** Whether it is a set of functions, or of such sets, and not data. */
const isService = ({ members, name }: ts.InterfaceDeclaration) =>
  members.some(ts.isMethodSignature) || /(?:Imports|Exports)$/.test(name.text);
