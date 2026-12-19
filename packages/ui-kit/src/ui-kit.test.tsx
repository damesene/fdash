import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RootList } from "./root-list.tsx";
import { StatusMessage } from "./status-message.tsx";

describe("RootList", () => {
  it("renders one button per root and marks read-only roots", () => {
    const html = renderToStaticMarkup(
      <RootList
        roots={[
          { id: "media", label: "Media", writable: true },
          { id: "backup", label: "Backup", writable: false },
        ]}
        onOpen={() => undefined}
      />,
    );
    expect(html.match(/<button/g)?.length).toBe(2);
    expect(html).toContain("Media");
    expect(html.match(/read-only/g)?.length).toBe(1);
  });

  it("explains an empty configuration", () => {
    expect(renderToStaticMarkup(<RootList roots={[]} onOpen={() => undefined} />)).toContain(
      "No roots are configured",
    );
  });
});

describe("StatusMessage", () => {
  it("uses the alert role for errors", () => {
    const html = renderToStaticMarkup(<StatusMessage tone="error" title="Offline" detail="Retrying" />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Retrying");
  });
});
