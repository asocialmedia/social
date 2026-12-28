import { mastodonAuthorId, mastodonInstance } from "@asm/protocols/discovery";
import { z } from "zod";

import type { MastodonRead } from "../reader/mastodon-read";
import { normalizeMastodonAccount } from "./mastodon-status";

const webfinger = z.object({
  subject: z.string(),
  links: z
    .array(
      z.object({
        rel: z.string(),
        type: z.string().optional(),
        href: z.string().optional(),
      })
    )
    .max(32),
});
const remoteAccount = z.object({
  uri: mastodonAuthorId,
  acct: z.string(),
  username: z.string().regex(/^[a-z0-9_]{1,64}$/iu),
});
type Read = (operation: MastodonRead, instance: string) => Promise<unknown>;

async function resolveActor(read: Read, uri: string, name: string) {
  const origin = mastodonInstance.parse(new URL(uri).hostname);
  const account = normalizeMastodonAccount(
    await read({ kind: "account", name }, origin),
    origin
  );
  return account?.author.id === uri ? [account.author] : [];
}

export async function resolveMastodonProfiles(
  read: Read,
  instance: string,
  term: string,
  exact: boolean
) {
  if (exact) {
    const finger = webfinger.parse(
      await read({ kind: "webfinger", name: term }, instance)
    );
    if (
      finger.subject.toLowerCase() !== `acct:${term}@${instance}`.toLowerCase()
    ) {
      return [];
    }
    const self = finger.links.find(
      (link) =>
        link.rel === "self" &&
        (link.type === "application/activity+json" ||
          link.type?.startsWith("application/ld+json"))
    );
    return resolveActor(read, mastodonAuthorId.parse(self?.href), term);
  }
  const { accounts } = z
    .object({ accounts: z.array(z.unknown()).max(6) })
    .parse(await read({ kind: "profiles", term }, instance));
  const local = accounts.flatMap((row) => {
    const account = normalizeMastodonAccount(row, instance);
    return account ? [account.author] : [];
  });
  // Directory entries give hints only. Verify at most two remote accounts at
  // their own origins before exposing any fields on a result card.
  const hints = accounts
    .flatMap((row) => {
      const hint = remoteAccount.safeParse(row).data;
      if (!hint) {
        return [];
      }
      const origin = new URL(hint.uri).hostname;
      return origin !== instance && hint.acct === `${hint.username}@${origin}`
        ? [hint]
        : [];
    })
    .slice(0, 2);
  const verified = await Promise.all(
    hints.map((hint) =>
      resolveActor(read, hint.uri, hint.username).catch(() => [])
    )
  );
  return [...local, ...verified.flat()];
}
