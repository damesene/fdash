import { cn } from "./cn.ts";
import { Icon, type IconName } from "./icons.tsx";
import { MaskIcon } from "./mask-icon.tsx";

/**
 * What a command's icon is drawn from (ADR-0026): an icon name, or a plugin command's look with
 * its own SVG (sanitised by the core) and the plugin badge.
 */
export type IconSource =
  | IconName
  | {
      /** The icon by meaning; drawn when there is no `svg`. */
      readonly name: IconName;
      /** A plugin's icon markup, drawn as a mask in the current text colour, never as markup. */
      readonly svg?: string;
      /** The command comes from a plugin: a small puzzle badge sits in the corner. */
      readonly plugin?: boolean;
    };

/**
 * A command's icon wherever commands show one (menus, bars, the header, the action bar page): the
 * one place that draws a plugin's own icon and the plugin badge, so no caller decides per place.
 * Decorative (`aria-hidden`): the control around it is named by the command's title. `className`
 * sizes the icon as it would size an `Icon`.
 */
export function Glyph({ source, className }: { readonly source: IconSource; readonly className?: string }) {
  const sized = className === undefined ? {} : { className };
  if (typeof source === "string") return <Icon name={source} {...sized} />;
  if (source.plugin !== true && source.svg === undefined) return <Icon name={source.name} {...sized} />;
  const picture =
    source.svg === undefined ? (
      <Icon name={source.name} className="size-full" />
    ) : (
      <MaskIcon svg={source.svg} />
    );
  return (
    <span aria-hidden="true" className={cn("relative inline-flex size-(--fd-icon-size) shrink-0", className)}>
      {picture}
      {source.plugin === true ? (
        <span
          aria-hidden="true"
          data-testid="plugin-badge"
          className="absolute -right-1 -bottom-1 flex size-icon-badge items-center justify-center rounded-full bg-plugin-badge-bg p-px text-plugin-badge-fg"
        >
          {/* Important: a parent's `[&_svg]` size (an icon button) must not grow the badge. */}
          <Icon name="plugin" className="size-full!" />
        </span>
      ) : null}
    </span>
  );
}
