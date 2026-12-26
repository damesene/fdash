import { useState } from "react";
import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";
import { useIsDark } from "./use-is-dark.ts";

export type PictureShape = "portrait" | "square" | "landscape";

/** `undefined`: it is still looked for; `null`: there is none. */
export type PictureSource = { readonly url: string; readonly darkUrl?: string } | null | undefined;

export interface PictureProps {
  readonly source: PictureSource;
  /** What it shows; empty when a text beside it says it. */
  readonly label: string;
  /** The room it gets: kept while it loads and when there is none. Without it the picture has its own shape. */
  readonly shape?: PictureShape;
  /** Sets its height. */
  readonly size: "row" | "card" | "line" | "small" | "large";
}

const HEIGHT = {
  row: "h-(--fd-picture-row)",
  card: "h-(--fd-picture-card)",
  // As high as a line of text: a logo beside words.
  line: "h-lh",
  small: "h-(--fd-picture-small)",
  large: "h-(--fd-picture-large)",
} as const;
const SHAPE = { portrait: "aspect-2/3", square: "aspect-square", landscape: "aspect-video" } as const;

/** A picture in a room of a fixed size, so nothing moves when it comes; a sign stands there when it does not. */
export function Picture({ source, label, shape, size }: PictureProps) {
  const isDark = useIsDark();
  const [failed, setFailed] = useState<string | undefined>(undefined);
  const url = isDark ? (source?.darkUrl ?? source?.url) : source?.url;
  const isMissing = source === null || (url !== undefined && failed === url);
  return (
    <span
      className={cn(
        "flex max-w-full shrink-0 items-center justify-center overflow-hidden rounded-sm text-muted-fg",
        HEIGHT[size],
        shape === undefined ? "w-fit" : [SHAPE[shape], "bg-pathbar-bg"],
      )}
    >
      {isMissing ? (
        <span {...(label === "" ? { "aria-hidden": true } : { role: "img", "aria-label": label })}>
          <Icon name="file" className="size-(--fd-icon-size)" />
        </span>
      ) : url === undefined ? null : (
        <img
          src={url}
          alt={label}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(url)}
          className={cn(
            "max-h-full max-w-full",
            shape === undefined ? "h-full object-contain" : "size-full object-cover",
          )}
        />
      )}
    </span>
  );
}
