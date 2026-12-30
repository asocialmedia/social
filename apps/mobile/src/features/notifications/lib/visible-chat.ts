import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

import { pathToNativeRoute } from "./push-path";

export function isVisibleChatPush(
  data: Record<string, unknown> | undefined,
  pathname: string,
  active: boolean
) {
  if (!active || typeof data?.path !== "string") {
    return false;
  }
  const direct =
    pathname.startsWith("/messages/") &&
    /^[\w-]+$/.test(pathname.slice("/messages/".length))
      ? pathname.slice("/messages/".length)
      : null;
  if (direct && data.path === "/messages" && typeof data.focus === "string") {
    const [nonce, digest] = data.focus.split(".");
    return Boolean(
      nonce &&
      digest &&
      bytesToHex(sha256(utf8ToBytes(`${nonce}:${direct}`))) === digest
    );
  }
  if (
    !direct &&
    !/^\/a\/[^/]+\/chat\/[^/]+(?:\/threads\/[^/]+)?$/.test(pathname)
  ) {
    return false;
  }
  return pathToNativeRoute(data.path).split("?")[0] === pathname;
}
