"use client";

import { Button } from "@asm/ui/shadui/button";
import {
  AlertCircle,
  ArchiveRestore,
  ChevronDown,
  FileArchive,
  FileText,
  Info,
  KeyRound,
  Trash2,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";

import { ORANGE_GRADIENT_CLASS } from "@/components/settings/settings-section-card";
import type { createArchiveReceiver } from "@/lib/messages/encrypted-download";
import type { ArchivedMessage } from "@/lib/messages/secure/archive";
import {
  deviceTransferKey,
  forgetDeviceTransferKey,
} from "@/lib/messages/transfer-key";
import { cn } from "@/lib/utils";

import { EncryptedFilePicker } from "./encrypted-file-picker";

const PRIMARY_ACTION_CLASS = cn(
  "h-10 rounded-xl px-5 text-sm font-semibold",
  ORANGE_GRADIENT_CLASS,
  "hover:from-[#ffa629] hover:to-[#f56a14] active:translate-y-px"
);

async function newReceiver(userId?: string) {
  const { createArchiveReceiver: generate } =
    await import("@/lib/messages/encrypted-download");
  return generate(userId ? await deviceTransferKey(userId) : undefined);
}

export function ReceiveChatArchive({ userId }: { userId: string }) {
  const [active, setActive] = useState(false);
  return (
    <details
      className="group surface-3d min-w-0 overflow-hidden rounded-2xl! text-sm"
      onToggle={(event) => setActive(event.currentTarget.open)}
    >
      <summary className="hover:bg-accent/35 flex cursor-pointer list-none items-center gap-3.5 p-4 transition-colors select-none sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="action-tile-icon-sky flex size-9 shrink-0 items-center justify-center rounded-xl">
          <ArchiveRestore aria-hidden="true" className="size-4.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="text-foreground block text-sm font-semibold">
            Receive an encrypted chat archive
          </span>
          <span className="text-muted-foreground mt-0.5 block text-xs">
            Create a transfer key to decrypt an exported archive on this browser
          </span>
        </span>
        <span className="action-tile-arrow flex size-8 shrink-0 items-center justify-center rounded-full">
          <ChevronDown
            aria-hidden="true"
            className="size-4 transition-transform duration-200 group-open:rotate-180"
          />
        </span>
      </summary>
      {active ? (
        <div className="border-border/60 border-t px-4 pt-4 pb-5 sm:px-5">
          <Receiver userId={userId} />
        </div>
      ) : null}
    </details>
  );
}

function Receiver({ userId }: { userId: string }) {
  const [messages, setMessages] = useState<ArchivedMessage[]>([]);
  const [persistent, setPersistent] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [tab, setTab] =
    useState<Awaited<ReturnType<typeof createArchiveReceiver>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const start = async (remember: boolean) => {
    setPersistent(remember);
    setConfirm(false);
    setBusy(true);
    setError("");
    await newReceiver(remember ? userId : undefined)
      .then(setTab)
      .catch(() =>
        setError(
          "This browser cannot create a transfer key. Use a secure connection and a browser with X25519 support."
        )
      );
    setBusy(false);
  };
  async function view(file: File) {
    if (!tab) {
      return;
    }
    setBusy(true);
    setMessages([]);
    setError("");
    try {
      setMessages(await tab.view(file));
    } catch {
      setError(
        "Couldn’t open the private text archive. Check the file and transfer key. The limit is 64 MiB or 100,000 messages."
      );
    }
    setBusy(false);
  }
  const save = async (file: File) => {
    if (!tab) {
      return;
    }
    setBusy(true);
    setError("");
    setMessages([]);
    await tab
      .open(file)
      .then((blob) => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "chat-archive.zip";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
        return setTab(undefined);
      })
      .catch((error_: unknown) =>
        setError(
          error_ instanceof RangeError
            ? "The encrypted file must be under 64 MiB."
            : "This file could not be opened. Check the transfer key and file."
        )
      );
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      <div
        className="well-3d flex items-start gap-2.5 rounded-xl px-3.5 py-3"
        role="note"
      >
        <Info
          aria-hidden="true"
          className="text-muted-foreground mt-0.5 size-4 shrink-0"
        />
        <p className="text-muted-foreground text-xs leading-relaxed">
          Transfer a copy of your history to this browser. The ZIP stays
          separate from your inbox. Only open archives you created yourself.
        </p>
      </div>

      {tab ? (
        <div className="space-y-4">
          <div className="well-3d flex flex-col gap-4 rounded-xl p-4 sm:flex-row sm:items-center">
            <div className="mx-auto inline-flex shrink-0 rounded-2xl bg-white p-2.5 shadow-sm sm:mx-0">
              <QRCodeSVG value={tab.recipient} size={140} marginSize={2} />
            </div>
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="space-y-1">
                <p className="text-foreground text-sm font-semibold">
                  Transfer public key
                </p>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  Keep this panel open. On your other device, scan or copy this
                  public key into “Save an encrypted copy” in the chat export
                  dialog. Verify the keys match before sending the file here.
                </p>
              </div>
              <code className="surface-3d text-foreground block rounded-xl px-3 py-2.5 font-mono text-xs leading-relaxed break-all select-all">
                {tab.recipient}
              </code>
            </div>
          </div>

          <div className="well-3d space-y-3.5 rounded-xl p-4">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <EncryptedFilePicker
                accept=".age"
                disabled={busy}
                label={
                  <>
                    <FileArchive
                      aria-hidden="true"
                      className="text-muted-foreground size-3.5"
                    />
                    Save an unencrypted ZIP from a transferred file
                  </>
                }
                resetAfterSelect
                onSelect={(chosen) => {
                  if (chosen) {
                    void save(chosen);
                  }
                }}
              />
              <EncryptedFilePicker
                accept=".age"
                disabled={busy}
                label={
                  <>
                    <FileText
                      aria-hidden="true"
                      className="text-muted-foreground size-3.5"
                    />
                    View a private text export here
                  </>
                }
                resetAfterSelect
                onSelect={(chosen) => {
                  if (chosen) {
                    void view(chosen);
                  }
                }}
              />
            </div>
            <p className="text-muted-foreground text-xs leading-relaxed">
              For private messages, use this key with “Export my local history”
              on the sending browser. The viewer shows text only and never
              imports messages into a chat.
            </p>
          </div>

          {messages.length > 0 ? (
            <ArchiveView rows={messages} close={() => setMessages([])} />
          ) : null}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-muted-foreground text-xs leading-relaxed">
              {persistent
                ? "This browser remembers the transfer key for this account. Clearing browser data loses the key."
                : "Closing this panel or reloading the page discards the temporary key."}{" "}
              The file limit is 64 MiB.
            </p>
            {persistent ? (
              <Button
                type="button"
                className="shrink-0 px-4 text-xs"
                disabled={busy}
                variant="danger-clean"
                onClick={async () => {
                  if (!confirm) {
                    setConfirm(true);
                    return;
                  }
                  setBusy(true);
                  setMessages([]);
                  await forgetDeviceTransferKey(userId)
                    .then(() => setTab(undefined))
                    .catch(() => setError("Unable to forget this key."));
                  setBusy(false);
                }}
              >
                <Trash2 aria-hidden="true" className="size-3.5" />
                {confirm
                  ? "Confirm loss of access to files encrypted for this key"
                  : "Forget transfer key"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="well-3d space-y-3 rounded-xl p-4">
          <div className="space-y-0.5">
            <p className="text-foreground text-sm font-semibold">
              Choose a transfer key
            </p>
            <p className="text-muted-foreground text-xs leading-relaxed">
              The saved option creates a key on first use. Use it only on a
              private device.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Button
              type="button"
              className={PRIMARY_ACTION_CLASS}
              onClick={() => start(false)}
              disabled={busy}
            >
              <KeyRound aria-hidden="true" className="size-4" />
              Create temporary key
            </Button>
            <Button
              type="button"
              className="h-10 px-4 text-sm font-medium"
              variant="surface"
              disabled={busy}
              onClick={() => start(true)}
            >
              Use a saved key on this browser
            </Button>
          </div>
        </div>
      )}

      {error ? (
        <div
          role="alert"
          className="well-3d-danger flex items-start gap-2.5 rounded-xl px-3.5 py-3"
        >
          <AlertCircle
            aria-hidden="true"
            className="text-destructive mt-0.5 size-4 shrink-0"
          />
          <p className="text-destructive text-xs leading-relaxed font-medium">
            {error}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function ArchiveView({
  rows,
  close,
}: {
  rows: ArchivedMessage[];
  close: () => void;
}) {
  const [page, setPage] = useState(0);
  return (
    <section
      aria-label="Transferred history"
      className="well-3d space-y-3 rounded-xl p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-muted-foreground text-xs">
          Read-only copy, newest first. Sender names in this file are
          unverified.
        </p>
        <Button
          type="button"
          className="h-8 shrink-0 px-3 text-xs"
          variant="surface"
          onClick={close}
        >
          Close history
        </Button>
      </div>
      <ol className="divide-border/50 max-h-96 divide-y overflow-y-auto">
        {rows.slice(page, page + 50).map((row) => (
          <li key={row.sequence} className="space-y-0.5 py-2.5 break-words">
            <bdi className="text-foreground text-xs font-semibold">
              {row.sender}
            </bdi>
            <p className="text-muted-foreground text-xs leading-relaxed whitespace-pre-wrap">
              {row.text}
            </p>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className="h-8 px-3 text-xs"
          variant="surface"
          disabled={!page}
          onClick={() => setPage(page - 50)}
        >
          Newer
        </Button>
        <Button
          type="button"
          className="h-8 px-3 text-xs"
          variant="surface"
          disabled={page + 50 >= rows.length}
          onClick={() => setPage(page + 50)}
        >
          Older
        </Button>
      </div>
    </section>
  );
}
