import { type ReactNode, useState } from "react";
import { cn } from "./cn.ts";
import type { RowLeading } from "./file-row.tsx";

/** A picture of a file in place of its type icon (ADR-0034). */
export interface RowThumbnailImage {
  /** The rendition's URL; the browser loads it lazily and keeps it (it changes with the file). */
  readonly src: string;
  /** A tiny image (a decoded ThumbHash) shown blurred until `src` has loaded. */
  readonly placeholder?: string;
  /** `src` could not be loaded (the type icon shows instead); the owner may offer a new `src`. */
  readonly onFailed?: () => void;
}

/**
 * A row decoration (`FileListRow.leading`) drawing a picture in place of the row's icon, which it
 * falls back to. Generic: whoever decorates rows (a feature module) supplies the picture.
 */
export function thumbnailLeading(image: RowThumbnailImage): RowLeading {
  return (icon, className) => (
    <RowThumbnail
      key={image.src}
      image={image}
      fallback={icon}
      {...(className === undefined ? {} : { className })}
    />
  );
}

/**
 * A row's thumbnail at the size of its type icon: the placeholder at once, the picture once it has
 * loaded, the type icon (`fallback`) when it cannot be loaded. Decorative, like the icon. Give it
 * a `key` of its `src`, so a new picture starts afresh.
 */
function RowThumbnail({
  image,
  fallback,
  className,
}: {
  readonly image: RowThumbnailImage;
  readonly fallback: ReactNode;
  readonly className?: string;
}) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  if (state === "failed") return fallback;
  return (
    <span
      aria-hidden="true"
      data-testid="row-thumbnail"
      data-state={state}
      className={cn("relative inline-block size-row-icon shrink-0 overflow-hidden rounded-sm", className)}
    >
      {image.placeholder === undefined || state === "loaded" ? null : (
        <img alt="" src={image.placeholder} className="absolute inset-0 size-full object-contain blur-xs" />
      )}
      <img
        alt=""
        src={image.src}
        loading="lazy"
        decoding="async"
        onLoad={() => setState("loaded")}
        onError={() => {
          setState("failed");
          image.onFailed?.();
        }}
        className={cn(
          "absolute inset-0 size-full object-contain",
          state === "loaded" ? "opacity-100" : "opacity-0",
        )}
      />
    </span>
  );
}
