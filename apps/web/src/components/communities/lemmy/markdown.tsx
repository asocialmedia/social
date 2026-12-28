import { lemmyLink, lemmyMarkdown } from "@asm/protocols/contracts";

import { cn } from "@/lib/utils";

export const externalRel = "noopener noreferrer nofollow ugc";

export function externalUrl(href: string | null | undefined) {
  const url = href && lemmyLink(href);
  return url ? new URL(url) : null;
}

export function LemmyMarkdown({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "text-foreground text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap sm:text-[15px]",
        className
      )}
    >
      {lemmyMarkdown(text).map((span, index) => {
        const link = externalUrl(span.href);
        const key = `span-${index}`;
        if (link) {
          return (
            <a
              className="text-primary underline underline-offset-2"
              href={link.href}
              key={key}
              rel={externalRel}
              target="_blank"
              title={link.hostname}
            >
              {span.text}
            </a>
          );
        }
        return (
          <span
            className={cn(
              span.style === "bold" && "font-bold",
              span.style === "italic" && "italic",
              span.style === "code" &&
                "bg-muted rounded px-1 font-mono text-sm",
              span.style === "quote" &&
                "text-muted-foreground border-primary/60 border-l-2 pl-2",
              span.style === "heading" && "text-lg font-bold"
            )}
            key={key}
          >
            {span.text}
          </span>
        );
      })}
    </div>
  );
}
