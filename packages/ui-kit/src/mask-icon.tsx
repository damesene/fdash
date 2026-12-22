/**
 * A plugin's own SVG icon (ADR-0026, OQ-7), drawn as a CSS mask in the current text colour: the
 * markup becomes an image, so it can run nothing, and the icon follows the theme. The one place
 * that turns plugin icon markup into something drawn. It fills its box.
 */
export function MaskIcon({ svg }: { readonly svg: string }) {
  return (
    <span
      data-testid="plugin-icon"
      className="block size-full bg-current mask-(--fd-glyph-mask) mask-contain mask-center mask-no-repeat"
      style={{ "--fd-glyph-mask": maskUrl(svg) }}
    />
  );
}

/** A CSS `url()` of the markup as a data URL (an image, so it can run nothing). */
function maskUrl(svg: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
