import type { ImgHTMLAttributes } from "react";
import "./attachment-thumbnail.css";

function thumbnailUrl(src: string) {
  // Demo data URLs and local upload previews don't have a thumbnail API.
  if (!src.startsWith("/api/")) return src;
  return src + (src.includes("?") ? "&" : "?") + "variant=thumb";
}

export function AttachmentThumbnail({ src, className, onLoad, ...props }: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  return <img key={src} {...props} className={["attachment-thumbnail", className].filter(Boolean).join(" ")}
    src={thumbnailUrl(src)} loading="lazy" decoding="async" onLoad={event => {
      event.currentTarget.dataset.loaded = "true";
      onLoad?.(event);
    }} />;
}
