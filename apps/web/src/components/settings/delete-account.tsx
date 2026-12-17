"use client";

import { Button } from "@asm/ui/shadui/button";
import { Checkbox } from "@asm/ui/shadui/checkbox";
import { Input } from "@asm/ui/shadui/input";
import { useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";

import { authClient } from "@/lib/auth/auth";

import { SettingsCard, SettingsCardHeading } from "./settings-section-card";

const path = "/api/users/account-deletion";
export function DeleteAccount({ username }: { username: string }) {
  const [communities, setCommunities] = useState<
    { id: string; slug: string }[]
  >([]);
  const [successors, setSuccessors] = useState<Record<string, string>>({});
  const missingSuccessor = communities.some(
    (space) => !successors[space.id]?.trim()
  );
  const [proof, setProof] = useState("");
  const [name, setName] = useState("");
  const [phrase, setPhrase] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const cancel = () => {
    setName("");
    setPhrase("");
    setProof("");
    setError("");
    setAcknowledged(false);
  };
  function confirm() {
    setBusy(true);
    setError("");
    return submit().finally(() => setBusy(false));
  }
  async function submit() {
    try {
      const response = await fetch(
        path,
        proof
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                username: name,
                successors,
                phrase,
                acknowledged,
                proof,
              }),
            }
          : { cache: "no-store" }
      );
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Unable to confirm deletion.");
        return;
      }
      if (!proof) {
        setProof(data.proof);
        setCommunities(data.communities);
        setSuccessors({});
        return;
      }
      if (data.status !== "accepted") {
        setError("Unable to confirm deletion.");
        return;
      }
      client.clear();
      try {
        localStorage.clear();
        sessionStorage.clear();
        await authClient.signOut();
      } catch {
        // Server sessions are already revoked.
      }
      window.location.replace("/login");
    } catch {
      setError(
        "We couldn’t confirm the result. Check your connection and try again."
      );
    }
  }
  return (
    <SettingsCard
      className="scroll-mt-24 space-y-4"
      id="settings-delete-account"
    >
      <SettingsCardHeading
        icon={Trash2}
        title="Delete account"
        description="Permanent and irreversible. Sign in again if your session is older than five minutes."
      />
      {proof ? (
        <div className="space-y-4 text-sm">
          <p>
            You’ll be signed out everywhere immediately. Your profile and posts
            disappear, and your comments become anonymous placeholders so
            replies survive.
          </p>
          <p>
            Your messages are erased. Others see read-only chats with “Deleted
            account” for 30 days. Your username, email and linked sign-ins are
            reserved for that period.
          </p>
          <p>
            Uploads and remaining account records are scheduled for removal
            within 30 days. There is no recovery period. Connected services keep
            their own accounts.
          </p>
          {communities.map((space) => (
            <label className="grid gap-2" key={space.id}>
              <span>Transfer a/{space.slug} to this moderator (username)</span>
              <Input
                value={successors[space.id] ?? ""}
                onChange={(event) => {
                  const { value } = event.target;
                  setSuccessors((previous) => ({
                    ...previous,
                    [space.id]: value,
                  }));
                }}
              />
            </label>
          ))}
          <label className="grid gap-2">
            <span>Enter your username ({username})</span>
            <Input
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="grid gap-2">
            <span>Type DELETE MY ACCOUNT</span>
            <Input
              autoComplete="off"
              value={phrase}
              onChange={(event) => setPhrase(event.target.value)}
            />
          </label>
          <label className="flex items-center gap-2">
            <Checkbox
              checked={acknowledged}
              onCheckedChange={(value) => setAcknowledged(value === true)}
            />
            I understand I can’t recover this account.
          </label>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              type="button"
              variant="premium-neutral"
              className="h-9 px-4"
              disabled={busy}
              onClick={cancel}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="btn-3d-danger h-9 rounded-full px-4 text-sm"
              variant="ghost"
              disabled={
                busy ||
                !acknowledged ||
                missingSuccessor ||
                name !== username ||
                phrase !== "DELETE MY ACCOUNT"
              }
              onClick={confirm}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              {busy ? "Deleting…" : "Permanently delete account"}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          className="btn-3d-danger h-9 rounded-full px-4 text-sm"
          variant="ghost"
          onClick={confirm}
          disabled={busy}
        >
          {busy ? "Checking…" : "Review account deletion"}
        </Button>
      )}
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </SettingsCard>
  );
}
