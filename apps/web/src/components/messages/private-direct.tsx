"use client";

import { normalizeMessageSearchQuery } from "@asm/messages/normalization";
import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { Textarea } from "@asm/ui/shadui/textarea";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";

import { saveEncryptedStream } from "@/lib/messages/save-encrypted-stream";
import type { LocalLine } from "@/lib/messages/secure/history";
import type { privateThread } from "@/lib/messages/secure/private-thread";
import type { HistoryPage } from "@/lib/messages/secure/search";

type Thread =
  | Awaited<
      ReturnType<typeof import("@/lib/messages/secure/den-thread").denThread>
    >
  | Awaited<ReturnType<typeof privateThread>>;

async function openThread(
  actor: string,
  peer: string | undefined,
  room: string,
  den?: import("@/lib/messages/secure/roster").DenMembership,
  replace = false
) {
  if (den) {
    const { denThread } = await import("@/lib/messages/secure/den-thread");
    return denThread(actor, room, den, replace);
  }
  if (!peer) {
    throw new Error("Missing conversation");
  }

  const { privateThread: open } =
    await import("@/lib/messages/secure/private-thread");
  return open(actor, peer, room);
}

export function PrivateDirect({
  actor,
  peer,
  den,
  room,
  membershipSeq = 0,
  onActivated,
}: {
  membershipSeq?: number;
  onActivated?: () => void;
  actor: string;
  peer?: string;
  den?: import("@/lib/messages/secure/roster").DenMembership;
  room: string;
}) {
  const community = room.startsWith("thread_");
  const groupLabel = community ? "Thread verification" : "Den verification";
  const verifyGroup = community ? "Verify thread" : "Verify Den";
  const [thread, setThread] = useState<Thread | null>(null);
  const [saved, setSaved] = useState<LocalLine[]>();
  const [ready, setReady] = useState(false);
  const [lines, setLines] = useState<LocalLine[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [verification, setVerification] = useState("");
  const [file, setFile] = useState<File>();
  const [fileVersion, setFileVersion] = useState(0);
  const [cleanup, setCleanup] = useState<string>();
  const [text, setText] = useState("");

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setCleanup(undefined);
    try {
      await action();
    } catch (error_) {
      if (error_ instanceof Error && error_.name === "ChangedDeviceError") {
        setReady(false);
        setError(
          "A device changed or is no longer available. Verify the remaining browsers again."
        );
      } else {
        setError(
          "Couldn’t finish. Check the devices are verified, then refresh before retrying. Nothing was sent to ordinary chat."
        );
      }
    }
    setBusy(false);
  }
  async function refresh(client: Thread) {
    const page = await client.refresh();
    setLines(page.lines);
    setMore(page.more);
    setReady(true);
  }
  return (
    <section
      className="space-y-3 border-t pt-3"
      aria-label="Private test messages"
    >
      <h3 className="text-sm font-medium">Private test messages</h3>
      <p className="text-muted-foreground text-xs">
        {den
          ? "Verify each participating browser. Membership changes require a new group."
          : "Messages go to the browsers you verify here."}{" "}
        This test keeps local history separate from ordinary chat. Clearing
        browser data loses your copy.
      </p>
      {error ? (
        <p role="alert" className="text-sm">
          {error}
        </p>
      ) : null}
      {thread ? null : (
        <Button
          disabled={busy}
          onClick={() =>
            perform(async () => {
              const opened = await openThread(actor, peer, room, den);
              setThread(opened);
              if (opened.pinned()) {
                await refresh(opened);
              }
            })
          }
        >
          Open private test
        </Button>
      )}
      {thread &&
      "previousVersions" in thread &&
      thread.previousVersions.length > 0 ? (
        <PreviousHistory thread={thread} community={community} />
      ) : null}
      {thread && !saved && (!den || thread.pinned()) ? (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            perform(async () => setSaved(await thread.savedHistory()))
          }
        >
          Read saved text
        </Button>
      ) : null}
      {thread && saved ? (
        <section aria-label="Saved private text" className="space-y-2">
          <p className="text-sm">
            Read only · This browser’s saved text. Messages and files won’t be
            fetched.
            {ready ? "" : " Verify devices before resuming delivery."}
          </p>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => setSaved(undefined)}
          >
            Close saved text
          </Button>
          {saved.length ? (
            <HistoryExport thread={thread} busy={busy} perform={perform} />
          ) : null}
          <LocalTranscript
            actor={actor}
            thread={thread}
            lines={saved}
            readOnly
          />
          {saved.length === 0 ? <p>No messages on this page.</p> : null}
          {saved.length === 50 ? (
            <Button
              disabled={busy}
              variant="outline"
              onClick={() =>
                perform(async () =>
                  setSaved(await thread.savedHistory(saved[0].sequence))
                )
              }
            >
              Read older messages
            </Button>
          ) : null}
          <Button
            disabled={busy}
            variant="outline"
            onClick={() =>
              perform(async () => setSaved(await thread.savedHistory()))
            }
          >
            Latest saved messages
          </Button>
        </section>
      ) : null}
      {thread && !saved && !ready ? (
        <div className="space-y-2">
          <p className="text-sm">
            Exchange these verification codes in person. Check who you’re
            talking to before continuing.
          </p>
          {den ? (
            <p className="text-sm">
              {den.owner === actor
                ? "On one owner browser, collect a code for every other participating browser, one per line. Include every member and check each user ID in person. On additional owner browsers, give this code to the first browser and paste its invitation."
                : "Give your code directly to the owner. Paste the invitation received in person from the owner."}
            </p>
          ) : (
            <p className="text-sm">
              Paste one code per line for every browser you want to include,
              including your other browsers. Include at least one from the other
              person. Verify the same set on each browser, leaving out its own
              code.
            </p>
          )}
          {den ? null : (
            <QRCodeSVG
              value={thread.code}
              marginSize={4}
              size={224}
              className="mx-auto rounded-lg"
            />
          )}
          {thread.code ? (
            <Textarea
              readOnly
              value={thread.code}
              aria-label="My verification code"
            />
          ) : null}
          <Textarea
            maxLength={den ? 2_000_000 : 31_744}
            disabled={busy}
            value={verification}
            onChange={(event) => setVerification(event.target.value)}
            aria-label={den ? groupLabel : "Peer verification code"}
            placeholder={
              den
                ? "Paste verified codes or invitation"
                : "Paste their verification code"
            }
          />
          <Button
            disabled={busy || !verification.trim()}
            onClick={() =>
              perform(async () => {
                await thread.verify(verification.trim());
                setVerification("");
                await refresh(thread);
              })
            }
          >
            {den ? verifyGroup : "Verify peer device"}
          </Button>
        </div>
      ) : null}
      {thread && !saved && ready ? (
        <div className="space-y-2">
          {community ? null : (
            <DeliveryConsent
              thread={thread}
              busy={busy}
              membershipSeq={membershipSeq}
              perform={perform}
              onActivated={onActivated}
            />
          )}
          {"invitation" in thread && thread.invitation ? (
            <label>
              Give this invitation to each verified member in person
              <Textarea
                aria-label={community ? "Thread invitation" : "Den invitation"}
                readOnly
                value={thread.invitation}
              />
            </label>
          ) : null}
          {den ? (
            <details className="text-sm">
              <summary>
                Change verified {community ? "thread" : "Den"} browsers
              </summary>
              <p>
                Every remaining browser must verify a new invitation with the
                owner. Previously saved text stays on this browser. Close the
                dialog before verifying to keep the current group.
              </p>
              <Button
                type="button"
                disabled={busy}
                variant="outline"
                onClick={() =>
                  perform(async () => {
                    const replacement = await openThread(
                      actor,
                      peer,
                      room,
                      den,
                      true
                    );
                    setReady(false);
                    setLines([]);
                    setText("");
                    setFile(undefined);
                    setVerification("");
                    setThread(replacement);
                  })
                }
              >
                Prepare new group
              </Button>
            </details>
          ) : null}
          {"verifiedCodes" in thread ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setVerification(thread.verifiedCodes());
                setReady(false);
              }}
            >
              Manage verified browsers
            </Button>
          ) : null}
          <HistoryExport thread={thread} busy={busy} perform={perform} />
          {lines.length > 0 ? (
            <details className="text-sm">
              <summary className="cursor-pointer">Manage relay copies</summary>
              <p className="text-muted-foreground my-2 text-xs">
                Permanently remove encrypted messages delivered to this browser
                through the last saved message in this conversation. Your local
                history, other devices’ copies and file expiry dates stay
                unchanged. Delivery records remain.
              </p>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  perform(async () => {
                    const { cleared } = await thread.clearDelivered();
                    setCleanup(
                      cleared > 0
                        ? `Removed ${cleared} from the relay.`
                        : "No delivered copies left to remove."
                    );
                  })
                }
              >
                Clear delivered copies
              </Button>
              {cleanup ? (
                <output className="mt-2 block text-xs">{cleanup}</output>
              ) : null}
            </details>
          ) : null}
          <LocalTranscript actor={actor} thread={thread} lines={lines} />
          <label className="block text-xs">
            Attach a private file (up to 32 MiB)
            <Input
              key={fileVersion}
              type="file"
              disabled={busy}
              onChange={(event) => setFile(event.target.files?.[0])}
            />
          </label>
          {file && (!file.size || file.size > 32 * 1024 * 1024) ? (
            <output>Choose a non-empty file up to 32 MiB.</output>
          ) : null}
          <Textarea
            disabled={busy}
            maxLength={16_384}
            aria-label="Private message"
            placeholder={
              den ? "Message verified members" : "Message verified browsers"
            }
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => perform(() => refresh(thread))}
            >
              {more ? "Read next messages" : "Refresh messages"}
            </Button>
            <Button
              disabled={
                busy ||
                (!text.trim() && !file) ||
                more ||
                Boolean(file && (!file.size || file.size > 32 * 1024 * 1024))
              }
              onClick={() =>
                perform(async () => {
                  const sent = await thread.send(text, file);
                  setFile(undefined);
                  setFileVersion((version) => version + 1);
                  setLines(sent);
                  setText("");
                })
              }
            >
              Send privately
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function HistoryExport({
  thread,
  busy,
  perform,
}: {
  thread: Pick<Thread, "archive">;
  busy: boolean;
  perform: (action: () => Promise<void>) => Promise<void>;
}) {
  const [recipient, setRecipient] = useState("");
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">Export my local history</summary>
      <p className="text-muted-foreground my-2 text-xs">
        Saves a read-only copy of messages on this browser. Use your own age
        public key and keep the private key separately. This file cannot restore
        a device or encryption session.
      </p>
      <Input
        value={recipient}
        autoComplete="off"
        aria-label="Age public recipient"
        placeholder="age1…"
        onChange={(event) => setRecipient(event.target.value)}
      />
      <Button
        className="mt-2"
        variant="outline"
        disabled={busy || !recipient.trim().startsWith("age1")}
        onClick={() =>
          perform(() =>
            saveEncryptedStream("private-messages.jsonl.age", () =>
              thread.archive(recipient)
            )
          )
        }
      >
        Save encrypted history
      </Button>
    </details>
  );
}

function senderLabel(thread: Thread, sender: string) {
  return "invitation" in thread ? sender : "Verified peer";
}
function LocalTranscript({
  actor,
  thread,
  lines,
  readOnly = false,
}: {
  readOnly?: boolean;
  actor: string;
  thread: Thread;
  lines: LocalLine[];
}) {
  const [query, setQuery] = useState("");
  const [before, setBefore] = useState<number>();
  const [result, setResult] = useState<{
    query: string;
    before?: number;
    page: HistoryPage | null;
    source: LocalLine[];
  } | null>(null);
  const searching = Boolean(query.trim());
  const { valid } = normalizeMessageSearchQuery(query);
  useEffect(() => {
    if (!valid) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      thread
        .search(query, controller.signal, before)
        .then((page) => {
          if (!controller.signal.aborted) {
            setResult({ query, before, page, source: lines });
          }
          return page;
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setResult({ query, before, page: null, source: lines });
          }
        });
    }, 150);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [before, lines, query, thread, valid]);
  const page =
    result?.query === query &&
    result.before === before &&
    result.source === lines
      ? result.page
      : undefined;
  const visible = searching ? (page?.lines ?? []) : lines;
  return (
    <>
      <Input
        aria-label="Search this device"
        placeholder="Search this device"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setBefore(undefined);
        }}
      />
      <ol
        className="max-h-56 space-y-2 overflow-y-auto"
        aria-label="Verified messages"
      >
        {visible.map((line) => (
          <li
            key={line.sequence}
            className="surface-3d rounded-lg px-3 py-2 text-sm"
          >
            <span className="text-muted-foreground block text-xs">
              {line.sender === actor ? "You" : senderLabel(thread, line.sender)}
            </span>
            <p className="break-words whitespace-pre-wrap">{line.text}</p>
            {line.attachment && !readOnly ? (
              <PrivateFile thread={thread} line={line} />
            ) : null}
          </li>
        ))}
      </ol>

      {searching && !valid ? <output>Enter 2 to 256 characters.</output> : null}
      {valid && page === undefined ? (
        <output>Searching this device…</output>
      ) : null}
      {valid && page === null ? (
        <output>Couldn’t read local history.</output>
      ) : null}
      {valid && page && page.lines.length === 0 ? (
        <output>No matches on this device.</output>
      ) : null}
      {page?.before ? (
        <Button
          variant="outline"
          onClick={() => setBefore(page.before ?? undefined)}
        >
          Older matches
        </Button>
      ) : null}
      {before ? (
        <Button variant="outline" onClick={() => setBefore(undefined)}>
          Newest matches
        </Button>
      ) : null}
    </>
  );
}

async function displayPreview(data: Blob, target: HTMLCanvasElement | null) {
  const image = await createImageBitmap(
    new Blob([data], { type: "image/jpeg" })
  );

  const context = target?.getContext("bitmaprenderer");
  if (!target || !context || image.width > 256 || image.height > 256) {
    image.close();
    throw new Error("Invalid thumbnail");
  }
  target.width = image.width;
  target.height = image.height;
  context.transferFromImageBitmap(image);
}

function PrivateFile({ thread, line }: { thread: Thread; line: LocalLine }) {
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { attachment } = line;
  if (!attachment) {
    return null;
  }
  async function retrieve(part: "file" | "thumbnail") {
    setBusy(true);
    setFailed(false);
    try {
      const data = await thread.download(line, part);
      if (part === "thumbnail") {
        await displayPreview(data, canvas.current);
        setShown(true);
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(data);
        link.download =
          line.attachment?.name.replaceAll(/[\\/\p{C}]/gu, "_") ||
          "attachment.bin";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      }
    } catch {
      setFailed(true);
    }
    setBusy(false);
  }
  return (
    <div className="space-y-2">
      <canvas
        hidden={!shown}
        ref={canvas}
        className="max-h-36 max-w-full rounded-lg"
        aria-label="Decrypted preview"
      />
      <p className="text-muted-foreground text-xs">
        Files expire after seven days. Only open downloads you trust.
      </p>
      {failed ? (
        <output>File unavailable, expired or failed verification.</output>
      ) : null}
      {attachment.sizes.thumbnail > 0 && !shown ? (
        <Button
          disabled={busy}
          variant="outline"
          onClick={() => retrieve("thumbnail")}
        >
          Show preview
        </Button>
      ) : null}
      <Button
        className="max-w-full"
        variant="outline"
        disabled={busy}
        onClick={() => retrieve("file")}
      >
        <span className="truncate">
          Download <bdi>{attachment.name}</bdi>
        </span>
      </Button>
    </div>
  );
}

function PreviousHistory({
  thread,
  community,
}: {
  community: boolean;
  thread: Extract<Thread, { previousVersions: string[] }>;
}) {
  const [page, setPage] = useState<
    { version: string } & Awaited<ReturnType<typeof thread.previous>>
  >();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch {
      setError("Couldn’t open or export this membership’s saved text.");
    }
    setBusy(false);
  }
  function load(version: string, before?: number) {
    return perform(async () => {
      setPage(undefined);
      const entries = await thread.previous(version, before);
      setPage({ version, ...entries });
    });
  }
  return (
    <details
      onToggle={(event) => {
        if (!event.currentTarget.open) {
          setPage(undefined);
        }
      }}
    >
      <summary className="cursor-pointer text-sm">
        Earlier {community ? "thread" : "Den"} history on this browser
      </summary>
      <p className="text-xs">
        Read-only text from past memberships. Files stay in the original
        conversation.
      </p>
      <div className="flex flex-wrap gap-2">
        {thread.previousVersions.map((version) => (
          <Button
            key={version}
            disabled={busy}
            type="button"
            variant="outline"
            onClick={() => load(version)}
          >
            Membership {version}
          </Button>
        ))}
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {page ? (
        <section
          aria-label={
            community ? "Earlier thread messages" : "Earlier Den messages"
          }
        >
          <h4>Membership {page.version} · Read only</h4>
          {page.lines.length ? (
            <>
              <p className="text-xs">
                Export includes only text saved for this membership.
              </p>
              <HistoryExport
                key={page.version}
                thread={page}
                busy={busy}
                perform={perform}
              />
            </>
          ) : null}
          {page.lines.length === 0 ? <p>No earlier messages saved.</p> : null}
          <ol>
            {page.lines.map((entry) => (
              <li key={entry.sequence} className="border-b py-2 break-words">
                <bdi>{entry.sender}</bdi>
                <p className="whitespace-pre-wrap">{entry.text}</p>
              </li>
            ))}
          </ol>
          {page.lines.length === 50 ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => load(page.version, page.lines[0].sequence)}
            >
              Read older messages
            </Button>
          ) : null}
        </section>
      ) : null}
    </details>
  );
}

function DeliveryConsent({
  thread,
  busy,
  membershipSeq,
  perform,
  onActivated,
}: {
  thread: Thread;
  busy: boolean;
  membershipSeq: number;
  perform: (work: () => Promise<void>) => Promise<void>;
  onActivated?: () => void;
}) {
  const [status, setStatus] =
    useState<Awaited<ReturnType<Thread["deliveryConsent"]>>>();
  const [confirm, setConfirm] = useState(false);
  function update(action: "approve" | "withdraw" | "status") {
    setConfirm(false);
    return perform(async () => {
      const result = await thread.deliveryConsent(action, membershipSeq);
      setStatus(result);
      if (result.version) {
        onActivated?.();
      }
    });
  }
  if (status?.version) {
    return (
      <output className="block">
        Private delivery only. Earlier history stays readable.
      </output>
    );
  }
  return (
    <div className="space-y-2 text-sm">
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => update("status")}
      >
        {status ? "Refresh approvals" : "Check delivery mode"}
      </Button>
      {status ? (
        <>
          <output className="block">
            {status.approved} of {status.required} approved. Each approval lasts
            five minutes. Once everyone agrees, this chat permanently switches
            to private delivery. Earlier history stays readable. Older clients
            can no longer send. Auto-delete and incognito will be unavailable.
          </output>
          {status.mine ? (
            <Button
              type="button"
              disabled={busy}
              onClick={() => update("withdraw")}
            >
              Withdraw approval
            </Button>
          ) : null}
          {!status.mine && confirm ? (
            <div className="flex gap-2">
              <Button
                type="button"
                disabled={busy}
                onClick={() => update("approve")}
              >
                Confirm permanent switch
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirm(false)}
              >
                Cancel
              </Button>
            </div>
          ) : null}
          {!status.mine && !confirm && (
            <Button
              type="button"
              disabled={busy}
              onClick={() => setConfirm(true)}
            >
              Allow private delivery only
            </Button>
          )}
        </>
      ) : null}
    </div>
  );
}
