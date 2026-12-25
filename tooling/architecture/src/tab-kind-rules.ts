import type { IForbiddenRuleType } from "dependency-cruiser";

/** Dependency rules of the tab kinds (ADR-0038): how other code and other kinds may reach one. */
export const TAB_KIND_RULES: readonly IForbiddenRuleType[] = [
  {
    name: "tab-kinds-entry-only",
    comment:
      "Code outside tab-kinds/ asks tabs (tab-questions.ts, tab-contents.ts) or uses a kind's entries (ADR-0038)",
    severity: "error",
    from: {
      path: "^(packages/web-core|apps/web)/src/",
      pathNot: "^(packages/web-core|apps/web)/src/(tab-kinds|testing)/",
    },
    to: {
      path: "^(packages/web-core|apps/web)/src/tab-kinds/",
      pathNot: [
        "^packages/web-core/src/tab-kinds/(index|tab-kind|tab-questions)\\.ts$",
        "^packages/web-core/src/tab-kinds/[^/]+/(index|commands)\\.ts$",
        "^apps/web/src/tab-kinds/tab-contents?\\.ts$",
      ],
    },
  },
  {
    name: "tab-kinds-isolated",
    comment: "One tab kind knows nothing of another (ADR-0038)",
    severity: "error",
    from: { path: "^(packages/web-core|apps/web)/src/tab-kinds/([^/]+)/" },
    to: {
      path: "^(packages/web-core|apps/web)/src/tab-kinds/[^/]+/",
      pathNot: "^(packages/web-core|apps/web)/src/tab-kinds/$2/",
    },
  },
];
