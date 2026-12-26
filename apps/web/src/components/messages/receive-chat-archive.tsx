"use client";

import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";

import type { createArchiveReceiver } from "@/lib/messages/encrypted-download";

async function newReceiver() {
  const { createArchiveReceiver: generate } =
    await import("@/lib/messages/encrypted-download");
  return generate();
}

export function ReceiveChatArchive() {
  const [active, setActive] = useState(false);
  return (
    <details
      className="surface-3d min-w-0 rounded-xl p-4 text-sm"
      onToggle={(event) => setActive(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">
        Receive an encrypted chat archive
      </summary>
      {active ? <Receiver /> : null}
    </details>
  );
}

function Receiver() {
  const [tab, setTab] =
    useState<Awaited<ReturnType<typeof createArchiveReceiver>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const start = async () => {
    setBusy(true);
    setError("");
    await newReceiver()
      .then(setTab)
      .catch(() =>
        setError(
          "This browser cannot create a transfer key. Use a secure connection and a browser with X25519 support."
        )
      );
    setBusy(false);
  };
  const save = async (file: File) => {
    if (!tab) {
      return;
    }
    setBusy(true);
    setError("");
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
    <div className="mt-3 space-y-3">
      <p className="text-muted-foreground">
        Transfer a copy of your history to this browser. The ZIP stays separate
        from your inbox. Only open archives you created yourself.
      </p>
      {tab ? (
        <>
          <p>
            Keep this panel open. On your other device, scan or copy this public
            key into “Save an encrypted copy” in the chat export dialog. Check
            that the keys match before sending the encrypted file here.
          </p>
          <QRCodeSVG
            value={tab.recipient}
            size={164}
            marginSize={4}
            className="mx-auto rounded-lg"
          />
          <code className="block break-all select-all">{tab.recipient}</code>
          <label className="block">
            Save an unencrypted ZIP from a transferred file
            <Input
              type="file"
              accept=".age"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) {
                  void save(file);
                }
              }}
            />
          </label>
          <p className="text-muted-foreground">
            Closing this panel or reloading the page discards the temporary key.
            The file limit is 64 MiB.
          </p>
        </>
      ) : (
        <Button
          type="button"
          variant="premium-neutral"
          onClick={start}
          disabled={busy}
        >
          Create transfer key
        </Button>
      )}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
