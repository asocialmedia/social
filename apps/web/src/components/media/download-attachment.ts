import type { ExternalPost } from "@asm/protocols/contracts";

let pending = false;
export async function downloadAttachment(
  id: string,
  external?: ExternalPost | null
) {
  if (pending) {
    return false;
  }
  pending = true;
  try {
    let path = `/api/media/download/${encodeURIComponent(id)}`;
    if (external) {
      const index = external.media.findIndex((item) => item.url === id);
      if (index === -1) {
        throw new Error("Attachment unavailable");
      }
      if (
        external.source === "mastodon" &&
        !id.startsWith("/api/protocols/mastodon/attachment?")
      ) {
        throw new Error("Attachment unavailable");
      }
      path =
        external.source === "mastodon"
          ? id
          : `/api/media/download/bluesky?${new URLSearchParams({
              uri: external.id,
              index: String(index),
            })}`;
    }
    const response = await fetch(path, {
      redirect: "error",
      cache: "no-store",
    });
    if (response.status === 429) {
      throw new Error("Too many downloads. Try again shortly.");
    }
    if (!response.ok) {
      throw new Error("Media unavailable. Try again later.");
    }
    const blob = await response.blob();
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;
    const filename = response.headers
      .get("content-disposition")
      ?.match(/filename="(?<name>[^"]+)"/i)?.groups?.name;
    link.download =
      filename ?? `asocialmedia.${blob.type.split("/")[1] ?? "bin"}`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return true;
  } finally {
    pending = false;
  }
}
