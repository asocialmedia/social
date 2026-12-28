import { z } from "zod";

export const BLUESKY_NATIVE_RETURN = "asocialmedia://settings";
export interface NativeAuthorizationTransport {
  digest: (verifier: string) => Promise<string>;
  randomId: () => string;
  request: (path: string, init: RequestInit) => Promise<unknown>;
  openBrowser: (
    url: string,
    returnUrl: string
  ) => Promise<{ type: string; url?: string }>;
}
export function authorizeNativeBluesky(
  handle: string,
  transport: NativeAuthorizationTransport
) {
  return authorizeNativeAccount("bluesky", handle, transport);
}

export function authorizeNativeMastodon(
  instance: string,
  transport: NativeAuthorizationTransport
) {
  return authorizeNativeAccount("mastodon", instance, transport);
}

async function authorizeNativeAccount(
  source: "bluesky" | "mastodon",
  handle: string,
  transport: NativeAuthorizationTransport
): Promise<string | null> {
  const mastodon = source === "mastodon";
  const path = mastodon
    ? "/api/protocols/mastodon/oauth"
    : "/api/protocols/bluesky/oauth/native";
  const verifier = `${transport.randomId()}${transport.randomId()}`;
  const state = transport.randomId();
  const challenge = await transport.digest(verifier);
  const start = z.object({ url: z.url() }).parse(
    await transport.request(path, {
      body: JSON.stringify(
        mastodon
          ? {
              action: "link",
              instance: handle.trim(),
              native: { challenge, state },
            }
          : { challenge, handle: handle.trim(), state }
      ),
      method: "POST",
    })
  );
  const result = await transport.openBrowser(start.url, BLUESKY_NATIVE_RETURN);
  if (result.type !== "success") {
    return null;
  }
  const returned = new URL(result.url ?? "");
  const expected = new URL(BLUESKY_NATIVE_RETURN);
  if (
    returned.protocol !== expected.protocol ||
    returned.host !== expected.host ||
    returned.pathname !== expected.pathname ||
    returned.searchParams.get("state") !== state
  ) {
    throw new Error("Unexpected authorization return. Try again.");
  }
  const code = returned.searchParams.get("code");
  if (!code || returned.searchParams.get(source) !== "authorized") {
    throw new Error("Account authorization was cancelled or expired.");
  }
  const saved = z.object({ handle: z.string() }).parse(
    await transport.request(path, {
      body: JSON.stringify(
        mastodon ? { action: "finish", code, verifier } : { code, verifier }
      ),
      method: "POST",
    })
  );
  return saved.handle;
}
