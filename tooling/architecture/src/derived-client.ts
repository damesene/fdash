import ts from "typescript";

/**
 * The web client's route calls are derived from the contracts' `routes` table
 * (m6-change-amplification B7): `routeCalls` in `apps/web/src/infrastructure/route-calls.ts` makes
 * one method per JSON route, and the `CoreClient` port declares them as a mapped type. A new route
 * then needs no client code. The rules fail on the old pattern, a hand-written method per route:
 * a `CoreClient` member named like a JSON route, or a `call(routes.<name>, ...)` for a JSON route
 * outside the generic file.
 */
export const CORE_CLIENT_FILE = "packages/web-core/src/ports/core-client.ts";
export const ROUTE_CALLS_FILE = "apps/web/src/infrastructure/route-calls.ts";

/** What a route's name says about how the client calls it. */
export interface RouteKinds {
  /** Routes with JSON (or no) bodies: derived calls. */
  readonly json: ReadonlySet<string>;
  /** JSON routes whose client method stays hand-written (`HAND_WRITTEN_ROUTES`, with its reason). */
  readonly handWritten: ReadonlySet<string>;
}

const lineOf = (sourceFile: ts.SourceFile, node: ts.Node) =>
  sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

/** `file:line: ...` for each member of the `CoreClient` interface named like a derived route call. */
export function coreClientViolations(source: string, kinds: RouteKinds): string[] {
  const sourceFile = ts.createSourceFile(CORE_CLIENT_FILE, source, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== "CoreClient") continue;
    for (const member of statement.members) {
      const name = member.name !== undefined && ts.isIdentifier(member.name) ? member.name.text : undefined;
      if (name !== undefined && kinds.json.has(name) && !kinds.handWritten.has(name)) {
        violations.push(
          `${CORE_CLIENT_FILE}:${lineOf(sourceFile, member)}: "${name}" is a JSON route; it is a derived call (RouteCalls)`,
        );
      }
    }
  }
  return violations;
}

/**
 * `file:line: ...` for each `call(routes.<name>, ...)` of a derived JSON route in a web file other
 * than the generic `route-calls.ts` (stream routes and hand-written ones may be called by name).
 */
export function routeCallViolations(file: string, source: string, kinds: RouteKinds): string[] {
  if (file === ROUTE_CALLS_FILE) return [];
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const [first] = node.arguments;
      const calledName = ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
      if (
        calledName === "call" &&
        first !== undefined &&
        ts.isPropertyAccessExpression(first) &&
        ts.isIdentifier(first.expression) &&
        first.expression.text === "routes" &&
        kinds.json.has(first.name.text) &&
        !kinds.handWritten.has(first.name.text)
      ) {
        violations.push(
          `${file}:${lineOf(sourceFile, node)}: calls the JSON route "${first.name.text}" by hand; use the derived call`,
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}
