import { sharedPostLink } from "@asm/messages";
import Link from "next/link";

export function SharedPostText({ content }: { content: string }) {
  const link = sharedPostLink(content);
  if (!link) {
    return content;
  }
  return (
    <>
      {link.caption}
      <Link
        href={link.path}
        className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
        title={link.href}
      >
        Open shared post ↗
      </Link>
    </>
  );
}
