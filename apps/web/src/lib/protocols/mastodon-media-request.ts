import { externalBlockIds, hiddenExternalTargets } from "@asm/db";
import { abortable } from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";

import { readMastodonResource } from "./mastodon-service";

export async function allowMastodonMedia(actor: string, uri?: string) {
  const [blocked, hidden] = await Promise.all([
    getSessionFromApi().then((session) => externalBlockIds(session?.user.id)),
    hiddenExternalTargets(uri ? [actor, uri] : [actor]),
  ]);
  return !blocked.has(actor) && !hidden.size;
}

// Only the in-flight public status lookup is shared. Each attachment still
// checks this viewer's blocks, moderation, revision and byte verdict itself.
interface StatusRead {
  controller: AbortController;
  readers: number;
  result: ReturnType<typeof readMastodonResource>;
}
const inFlight = new Map<string, StatusRead>();

export async function readMastodonMediaStatus(
  uri: string,
  revision: string,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const key = JSON.stringify([uri, revision]);
  const input = { kind: "status", uri, media: "1" } as const;
  let task = inFlight.get(key);
  if (!task) {
    if (inFlight.size >= 128) {
      return await readMastodonResource(input, signal);
    }
    const controller = new AbortController();
    task = {
      controller,
      readers: 0,
      result: readMastodonResource(input, controller.signal),
    };
    inFlight.set(key, task);
  }
  task.readers += 1;
  try {
    return await abortable(task.result, signal);
  } finally {
    task.readers -= 1;
    if (!task.readers) {
      inFlight.delete(key);
      task.controller.abort();
    }
  }
}
