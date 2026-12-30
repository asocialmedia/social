"use client";

import { Button } from "@asm/ui/shadui/button";
import { Checkbox } from "@asm/ui/shadui/checkbox";
import { Input } from "@asm/ui/shadui/input";
import { useQueryClient } from "@tanstack/react-query";
import { Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { authClient } from "@/lib/auth/auth";
import { clearOfflineSearch } from "@/lib/messages/clear-offline-search";
import { forgetAccountMessages } from "@/lib/messages/secure/forget";
import { clearSessionStorage } from "@/lib/messages/secure/session-storage";
import { eraseBrowserFeedback } from "@/lib/recommendations/feedback-journal";
import { passReceipt, validReceipt } from "@/lib/users/deletion-receipt";

import { SettingsCard } from "./settings-section-card";

const path = "/api/users/account-deletion";
export function DeleteAccount({ username }: { username: string }) {
  const [communities, setCommunities] = useState<
    { id: string; slug: string }[]
  >([]);
  const [successors, setSuccessors] = useState<Record<string, string>>({});
  const missingSuccessor = communities.some(
    (space) => !successors[space.id]?.trim()
  );
  const [actor, setActor] = useState("");
  const [receipt, setReceipt] = useState("");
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
    setReceipt("");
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
        if (typeof data.userId !== "string" || !data.userId) {
          setError("Reload settings to review account deletion.");
          return;
        }
        setActor(data.userId);
        setReceipt(validReceipt(data.receipt) ? data.receipt : "");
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
      const cleanup = Promise.allSettled([
        clearSessionStorage(actor),
        eraseBrowserFeedback(),
        forgetAccountMessages(actor),
        clearOfflineSearch(),
        authClient.signOut(),
      ]);
      // A blocked browser database must not keep a revoked session on screen.
      const deadline = Promise.withResolvers<null>();
      const timeout = window.setTimeout(() => deadline.resolve(null), 5000);
      await Promise.race([cleanup, deadline.promise]);
      window.clearTimeout(timeout);
      if (validReceipt(data.receipt)) {
        passReceipt(data.receipt);
        window.location.replace("/deletion-status");
      } else {
        window.location.replace("/login");
      }
    } catch {
      setError(
        "We couldn’t confirm the result. Check your connection and try again."
      );
    }
  }
  return (
    <section
      className="scroll-mt-24 space-y-4 rounded-2xl bg-linear-to-b from-[#c72734] to-[#8e1124] p-5 text-white shadow-[inset_0_0_0_1px_#ffffff54,inset_0_2px_2px_#ffffff59,0_0_0_1px_#680916,0_3px_6px_#42061433] sm:p-6"
      id="settings-delete-account"
      aria-labelledby="delete-account-heading"
    >
      <div className="flex items-center gap-3">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-linear-to-b from-white/22 to-white/10 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.28),inset_0_1.5px_2px_rgba(255,255,255,0.42),0_0_0_1px_rgba(255,255,255,0.24),0_2px_4px_rgba(66,6,20,0.18)]">
          <TriangleAlert aria-hidden className="size-6" />
        </div>
        <div>
          <h3 id="delete-account-heading" className="text-lg font-semibold">
            Delete account
          </h3>
          <p className="text-sm font-medium">This can’t be undone.</p>
        </div>
      </div>
      <p className="max-w-prose text-sm leading-relaxed">
        You’ll lose your profile, posts and messages, including private chat
        history and the archive key on this browser. Decrypt any archives that
        need this key and save an independent backup first. To continue, you
        must have signed in within the last five minutes.
      </p>
      {proof ? (
        <SettingsCard className="text-foreground space-y-4 rounded-xl! p-4 text-sm sm:p-4">
          <p>
            You’ll be signed out everywhere immediately. Your profile and posts
            disappear, and your comments become anonymous placeholders so
            replies survive.
          </p>
          <p>
            Your messages are removed from standard chats. Others see read-only
            chats with “Deleted account” for 30 days. Copies on other devices
            and downloaded archives can remain. Your username, email and linked
            sign-ins are reserved for that period.
          </p>
          <p>
            Uploads and remaining account records are scheduled for removal
            within 30 days. There is no recovery period. Connected services keep
            their own accounts.
          </p>
          {receipt ? (
            <label className="grid gap-2">
              <span>
                Save this private receipt code before confirming. Use it at
                /deletion-status to check progress after sign-out.
              </span>
              <Input
                readOnly
                autoComplete="off"
                value={receipt}
                onFocus={(event) => event.target.select()}
              />
            </label>
          ) : null}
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
              variant="surface"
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
        </SettingsCard>
      ) : (
        <Button
          type="button"
          className="h-10 rounded-full px-4 text-sm font-semibold"
          variant="on-danger"
          onClick={confirm}
          disabled={busy}
        >
          <Trash2 aria-hidden className="size-4" />
          {busy ? "Checking…" : "Review account deletion"}
        </Button>
      )}
      {error ? (
        <p
          role="alert"
          className="rounded-xl bg-black/20 p-3 text-sm text-white"
        >
          {error}
        </p>
      ) : null}
    </section>
  );
}
