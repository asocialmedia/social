"use client";

import { Button } from "@asm/ui/shadui/button";
import { Checkbox } from "@asm/ui/shadui/checkbox";
import { Textarea } from "@asm/ui/shadui/textarea";
import { FileLock2 } from "lucide-react";
import { useState } from "react";

import { saveEncryptedStream } from "@/lib/messages/save-encrypted-stream";

import { SettingsCard, SettingsCardHeading } from "./settings-section-card";

const loadArchive = () => import("@/lib/users/account-archive");

export function AccountArchiveCard({ accountId }: { accountId: string }) {
  const [identity, setIdentity] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  function reset() {
    setIdentity("");
    setConfirmed(false);
    setStatus("");
  }
  async function prepare() {
    setBusy(true);
    reset();
    try {
      const { generateIdentity } = await loadArchive();
      setIdentity(await generateIdentity());
    } catch {
      setStatus("Couldn’t create an export key in this browser.");
    }
    setBusy(false);
  }
  async function download() {
    if (!identity || !confirmed || busy) {
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      await saveEncryptedStream("asocialmedia-account.json.age", async () => {
        const { encryptedAccountArchive } = await loadArchive();
        return encryptedAccountArchive(accountId, identity);
      });
      reset();
      setStatus(
        "Encrypted export prepared. Keep your saved key separate from the file."
      );
    } catch (error) {
      setStatus(
        error instanceof DOMException && error.name === "AbortError"
          ? "Download canceled. You can still use this key."
          : "Couldn’t export this account. Check that you’re still signed in to the same account."
      );
    }
    setBusy(false);
  }
  return (
    <SettingsCard className="flex flex-col gap-4">
      <SettingsCardHeading
        icon={FileLock2}
        title="Encrypted account export"
        description="Download your profile, email, birthday, visible community memberships, network settings and this browser’s activity choices. Posts, messages and login credentials are excluded."
      />
      {identity ? (
        <>
          <label className="space-y-2 text-sm">
            <span>Private export key</span>
            <Textarea
              readOnly
              spellCheck={false}
              autoComplete="off"
              className="font-mono"
              value={identity}
            />
          </label>
          <p className="text-muted-foreground text-sm">
            Save the entire key in a password manager. Use it with age to
            decrypt the JSON file. Closing this page loses the key.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              disabled={busy}
              checked={confirmed}
              onCheckedChange={(value) => setConfirmed(value === true)}
            />
            I saved my private export key.
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="premium"
              disabled={busy || !confirmed}
              onClick={download}
            >
              Download encrypted account data
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={reset}
            >
              Discard key
            </Button>
          </div>
        </>
      ) : (
        <Button
          type="button"
          className="self-start"
          variant="outline"
          disabled={busy}
          onClick={prepare}
        >
          Create export key
        </Button>
      )}
      {status ? <output className="text-sm">{status}</output> : null}
    </SettingsCard>
  );
}
