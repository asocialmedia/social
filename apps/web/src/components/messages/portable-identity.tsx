"use client";

import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import {
  AlertCircle,
  ChevronDown,
  Download,
  Info,
  KeyRound,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";

import { ORANGE_GRADIENT_CLASS } from "@/components/settings/settings-section-card";
import { cn } from "@/lib/utils";

import { EncryptedFilePicker } from "./encrypted-file-picker";

const tools = () => import("@/lib/messages/portable-identity");

const PRIMARY_ACTION_CLASS = cn(
  "h-10 rounded-xl px-5 text-sm font-semibold",
  ORANGE_GRADIENT_CLASS,
  "hover:from-[#ffa629] hover:to-[#f56a14] active:translate-y-px"
);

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
      className="group surface-3d min-w-0 overflow-hidden rounded-2xl! text-sm"
    >
      <summary className="hover:bg-accent/35 flex cursor-pointer list-none items-center gap-3.5 p-4 transition-colors select-none sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="action-tile-icon-orange flex size-9 shrink-0 items-center justify-center rounded-xl">
          <KeyRound aria-hidden="true" className="size-4.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="text-foreground block text-sm font-semibold">
            {restoreOnly
              ? "Restore a message key backup"
              : "Back up or restore your message key"}
          </span>
          <span className="text-muted-foreground mt-0.5 block text-xs">
            {restoreOnly
              ? "Upload an encrypted .age backup to unlock this browser"
              : "Export an encrypted backup file or restore one on this device"}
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
          <BackupControls
            userId={userId}
            key={userId}
            restoreOnly={restoreOnly}
          />
        </div>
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
          This restores the current key on this browser. Automatic recovery
          stays on. It cannot undo a reset or recover deleted chats.
        </p>
      </div>

      {!restoreOnly &&
        (backup ? (
          <div className="well-3d-current space-y-3 rounded-xl p-4">
            <div className="flex items-start gap-2.5">
              <ShieldCheck
                aria-hidden="true"
                className="text-primary mt-0.5 size-4.5 shrink-0"
              />
              <div className="min-w-0 space-y-1">
                <p className="text-foreground text-sm font-semibold">
                  Save your recovery key
                </p>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  Store this key in your password manager and keep it separate
                  from the backup file. Anyone with both can unlock your message
                  key.
                </p>
              </div>
            </div>
            <code className="well-3d text-foreground block rounded-xl px-3.5 py-3 font-mono text-xs leading-relaxed break-all select-all">
              {backup.secret}
            </code>
            <Button
              type="button"
              className={PRIMARY_ACTION_CLASS}
              onClick={() => {
                saveBackup(backup.encrypted);
                setBackup(null);
              }}
            >
              <Download aria-hidden="true" className="size-4" />
              I saved the key. Download backup
            </Button>
          </div>
        ) : (
          <div className="well-3d flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-0.5">
              <p className="text-foreground text-sm font-semibold">
                Create a backup
              </p>
              <p className="text-muted-foreground text-xs leading-relaxed">
                Generate an encrypted .age copy protected by a separate recovery
                key.
              </p>
            </div>
            <Button
              type="button"
              className="h-9 shrink-0 px-4 text-xs font-semibold"
              disabled={busy}
              variant="surface"
              onClick={create}
            >
              Create encrypted backup
            </Button>
          </div>
        ))}

      {!backup && (
        <div className="well-3d space-y-3.5 rounded-xl p-4">
          <div className="space-y-0.5">
            <p className="text-foreground text-sm font-semibold">
              Restore from a backup
            </p>
            <p className="text-muted-foreground text-xs leading-relaxed">
              Select your backup file and enter the recovery key that came with
              it.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <EncryptedFilePicker
              accept=".age"
              disabled={busy}
              file={file}
              label="Encrypted backup"
              onClear={() => setFile(undefined)}
              onSelect={setFile}
            />
            <label className="block space-y-1.5">
              <span className="text-foreground text-xs font-medium">
                Backup recovery key
              </span>
              <Input
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="Enter recovery key"
                className="h-10 text-xs"
                disabled={busy}
                value={secret}
                maxLength={128}
                onChange={(event) => setSecret(event.target.value)}
              />
            </label>
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              className={PRIMARY_ACTION_CLASS}
              disabled={busy || !file || !secret.trim()}
              onClick={restore}
            >
              <RotateCcw aria-hidden="true" className="size-4" />
              Restore on this device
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
