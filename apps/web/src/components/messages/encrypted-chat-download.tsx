"use client";

import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { useState } from "react";

interface ArchivePicker {
  showSaveFilePicker?: (options: {
    suggestedName: string;
  }) => Promise<{ createWritable: () => Promise<WritableStream<Uint8Array>> }>;
}

async function saveArchive(url: string, exportId: string, recipient: string) {
  const name = `chat-${exportId}.zip.age`;
  const handle = await (window as Window & ArchivePicker).showSaveFilePicker?.({
    suggestedName: name,
  });
  const { encryptedChatArchive, boundedArchive } =
    await import("@/lib/messages/encrypted-download");
  const archive = await encryptedChatArchive(url, recipient);
  if (handle) {
    const output = await handle.createWritable().catch(async (error_) => {
      await archive.cancel();
      throw error_;
    });
    await archive.pipeTo(output);
    return;
  }
  const file = await boundedArchive(archive);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export function EncryptedChatDownload({
  url,
  exportId,
}: {
  url: string;
  exportId: string;
}) {
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setError("");
    setBusy(true);
    await saveArchive(url, exportId, recipient).catch((error_: unknown) => {
      if (error_ instanceof DOMException && error_.name === "AbortError") {
        return;
      }
      setError(
        error_ instanceof RangeError
          ? "Try a smaller export or a browser that supports streaming directly to a file."
          : "Couldn’t save the encrypted file. Check your age public key and export expiry."
      );
    });
    setBusy(false);
  };
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Save an encrypted copy
      </summary>
      <p className="text-muted-foreground my-2">
        The server prepares the ZIP. This browser encrypts it before saving.
        Keep the matching age private key to open it later.
      </p>
      <Input
        aria-label="age public key"
        autoComplete="off"
        spellCheck={false}
        placeholder="age1…"
        value={recipient}
        disabled={busy}
        onChange={(event) => setRecipient(event.target.value)}
      />
      <Button
        type="button"
        className="mt-2"
        variant="premium"
        disabled={busy || !recipient.trim().startsWith("age1")}
        onClick={save}
      >
        {busy ? "Encrypting…" : "Save encrypted ZIP"}
      </Button>
      {error ? (
        <p role="alert" className="text-destructive mt-2">
          {error}
        </p>
      ) : null}
    </details>
  );
}
