import type { ComponentPropsWithRef } from "react";

import { cn } from "@/lib/utils";

export const messageActionBarClass =
  "panel-3d flex shrink-0 items-center rounded-full! p-0.5";

export function MessageActionButton({
  className,
  ...props
}: ComponentPropsWithRef<"button"> & { "aria-label": string }) {
  return (
    <button
      type="button"
      title={props["aria-label"]}
      className={cn(
        "pill-3d-hover text-foreground/85 data-[state=open]:bg-muted grid size-8 shrink-0 cursor-pointer place-items-center rounded-full focus-visible:-outline-offset-2! active:scale-95 [&_svg]:size-4",
        className
      )}
      {...props}
    />
  );
}
