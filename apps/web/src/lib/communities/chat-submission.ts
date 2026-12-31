import type { CommunityChatMessage } from "@asm/messages";

type Outgoing = { clientId: string; replyToId?: string } & (
  | { content: string }
  | { stickerId: string }
);

export type CommunitySubmission = {
  outgoing: Outgoing;
} & ({ status: "sending" } | { status: "failed"; error: string });

export function createCommunityChatSender(
  post: (
    outgoing: Outgoing,
    signal: AbortSignal
  ) => Promise<CommunityChatMessage>,
  publish: (next: CommunitySubmission | null) => void
) {
  let pending: CommunitySubmission | null = null;
  let flight: {
    controller: AbortController;
    confirmed?: CommunityChatMessage;
  } | null = null;
  let generation = 0;

  function update(next: CommunitySubmission | null) {
    pending = next;
    publish(next);
  }

  async function run(outgoing: Outgoing, onAccepted?: () => void) {
    const attempt: NonNullable<typeof flight> = {
      controller: new AbortController(),
    };
    const revision = generation;
    flight = attempt;
    update({ outgoing, status: "sending" });
    try {
      onAccepted?.();
      const message = await post(outgoing, attempt.controller.signal);
      if (revision !== generation) {
        return null;
      }
      if (flight === attempt) {
        update(null);
      }
      return message;
    } catch (error) {
      if (revision !== generation) {
        return null;
      }
      if (attempt.confirmed) {
        return attempt.confirmed;
      }
      if (flight === attempt) {
        update({
          outgoing,
          status: "failed",
          error: error instanceof Error ? error.message : "Message didn't send",
        });
      }
      return null;
    } finally {
      if (flight === attempt) {
        flight = null;
      }
    }
  }

  return {
    send: (outgoing: Outgoing, onAccepted?: () => void) =>
      flight || pending ? Promise.resolve(null) : run(outgoing, onAccepted),
    retry: () =>
      !flight && pending?.status === "failed"
        ? run(pending.outgoing)
        : Promise.resolve(null),
    discard() {
      if (!flight) {
        update(null);
      }
    },
    reset() {
      generation += 1;
      flight?.controller.abort();
      flight = null;
      update(null);
    },
    observe(messages: readonly CommunityChatMessage[], viewerId?: string) {
      if (!pending || !viewerId) {
        return;
      }
      const { clientId } = pending.outgoing;
      const confirmed = messages.find(
        (message) =>
          message.senderId === viewerId && message.clientId === clientId
      );
      if (!confirmed) {
        return;
      }
      if (flight) {
        flight.confirmed = confirmed;
        flight.controller.abort();
        flight = null;
      }
      update(null);
    },
  };
}

export async function postCommunityChatMessage(
  roomUrl: string,
  outgoing: Outgoing,
  signal: AbortSignal
): Promise<CommunityChatMessage> {
  const response = await fetch(`${roomUrl}/messages`, {
    body: JSON.stringify(outgoing),
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(body?.error ?? "Message didn't send");
  }
  const result = (await response.json()) as { message: CommunityChatMessage };
  return result.message;
}
