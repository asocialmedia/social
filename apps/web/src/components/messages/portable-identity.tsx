"use client";

import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { useState } from "react";

const tools = () => import("@/lib/messages/portable-identity");

function saveBackup(bytes: Uint8Array) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" })
  );
  link.download = "message-identity.age";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export function PortableIdentity({
  userId,
  restoreOnly = false,
}: {
  userId: string;
  restoreOnly?: boolean;
}) {
  const [active, setActive] = useState(false);
  return (
    <details
      onToggle={(event) => setActive(event.currentTarget.open)}
      className="surface-3d min-w-0 rounded-xl p-4 text-sm"
    >
      <summary className="cursor-pointer font-medium">
        {restoreOnly
          ? "Restore a message key backup"
          : "Back up or restore your message key"}
      </summary>
      {active ? (
        <BackupControls
          userId={userId}
          key={userId}
          restoreOnly={restoreOnly}
        />
      ) : null}
    </details>
  );
}

function BackupControls({
  userId,
  restoreOnly,
}: {
  userId: string;
  restoreOnly: boolean;
}) {
  const [backup, setBackup] = useState<{
    secret: string;
    encrypted: Uint8Array;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File>();
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const create = async () => {
    setBusy(true);
    setError("");
    await tools()
      .then((api) => api.createLocalBackup(userId))
      .then(setBackup)
      .catch(() =>
        setError(
          "Open Messages on a device that can read your chats, then try again."
        )
      );
    setBusy(false);
  };
  const restore = async () => {
    if (!file) {
      return;
    }
    setBusy(true);
    setError("");
    await tools()
      .then((api) => api.restoreLocalBackup(userId, file, secret))
      .then(() => window.location.assign("/messages"))
      .catch(() =>
        setError(
          "Restore failed. Check the file, recovery key, account and browser storage. A reset invalidates earlier backups."
        )
      );
    setSecret("");
    setBusy(false);
  };
  return (
    <div className="mt-3 space-y-3">
      <p className="text-muted-foreground">
        This restores the current key on this browser. Automatic recovery stays
        on. It cannot undo a reset or recover deleted chats.
      </p>
      {!restoreOnly &&
        (backup ? (
          <div className="space-y-2">
            <p>
              Save this recovery key in your password manager. Keep it separate
              from the backup. Anyone with both can unlock your message key.
            </p>
            <code className="block break-all select-all">{backup.secret}</code>
            <Button
              type="button"
              variant="premium"
              onClick={() => {
                saveBackup(backup.encrypted);
                setBackup(null);
              }}
            >
              I saved the key. Download backup
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            disabled={busy}
            variant="premium-neutral"
            onClick={create}
          >
            Create encrypted backup
          </Button>
        ))}
      {!backup && (
        <>
          <label className="block">
            Encrypted backup
            <Input
              type="file"
              accept=".age"
              disabled={busy}
              onChange={(event) => setFile(event.target.files?.[0])}
            />
          </label>
          <label className="block">
            Backup recovery key
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              value={secret}
              maxLength={128}
              onChange={(event) => setSecret(event.target.value)}
            />
          </label>
          <Button
            type="button"
            variant="premium"
            disabled={busy || !file || !secret.trim()}
            onClick={restore}
          >
            Restore on this device
          </Button>
        </>
      )}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
