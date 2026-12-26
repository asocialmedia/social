import { Encrypter, identityToRecipient } from "age-encryption";

import { collectionEnabled } from "@/lib/privacy-preferences";

export { generateIdentity } from "age-encryption";

export async function encryptedAccountArchive(
  accountId: string,
  identity: string,
  load: (path: string, options: RequestInit) => Promise<Response> = fetch
) {
  const writer = new Encrypter();
  writer.addRecipient(await identityToRecipient(identity));
  const response = await load("/api/users/me/export", {
    cache: "no-store",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    headers: { "X-Export-Account": accountId },
  });
  if (
    !response.ok ||
    response.headers.get("content-type")?.split(";")[0] !== "application/json"
  ) {
    await response.body?.cancel();
    throw new Error("Account export unavailable");
  }
  const snapshot = await response.json();
  if (
    !accountId ||
    snapshot?.format !== "asm-account-export-v1" ||
    snapshot.account?.id !== accountId
  ) {
    throw new Error("Account changed");
  }
  const text = JSON.stringify(
    {
      ...snapshot,
      browserPreferences: {
        recommendations: collectionEnabled("recommendations"),
        onlineChatSearch: collectionEnabled("onlineChatSearch"),
        searchMetrics: collectionEnabled("searchMetrics"),
      },
    },
    null,
    2
  );
  return writer.encrypt(new Blob([text]).stream());
}
