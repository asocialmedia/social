"use client";

import { resolveRecoveryState, recoveryLabels } from "@asm/messages";
import type { RecoveryState } from "@asm/messages";
import { Button } from "@asm/ui/shadui/button";
import { KeyRound, RefreshCw, ShieldCheck, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { ResetIdentityDialog } from "@/components/messages/message-identity-recovery";
import { PortableIdentity } from "@/components/messages/portable-identity";
import { ReceiveChatArchive } from "@/components/messages/receive-chat-archive";
import {
  SettingsCard,
  SettingsCardHeading,
  SETTINGS_SUBCARD_CLASS,
} from "@/components/settings/settings-section-card";
import { toast } from "@/lib/gooey-toast";
import { fetchIdentity, resetMessageIdentity } from "@/lib/messages/client";
import { clearStoredPrivateKey } from "@/lib/messages/crypto";

// Settings entry for message encryption.
//
// Messages are encrypted with a key backed up on the server, so recovery on a
// new device is automatic: opening Messages re-derives the backup key from the
// stored identity row with nothing to type or save. This card reflects that
// state and offers the accountable "start over" path (a fresh keypair) for the
// rare case where a row can no longer be read. Deliberately self-contained
// rather than reading MessageIdentityProvider: Settings is not wrapped in that
// provider.

export default function MessageRecoveryCard() {
  const { user } = useSession();
  const userId = user?.id;
  const [state, setState] = useState<RecoveryState>("loading");
  const [resetOpen, setResetOpen] = useState(false);

  const load = useCallback(async () => {
    if (!userId) {
      return;
    }
    try {
      const { identity } = await fetchIdentity();
      setState(resolveRecoveryState({ identityExists: identity !== null }));
    } catch {
      setState(resolveRecoveryState({ identityExists: null }));
    }
  }, [userId]);

  useEffect(() => {
    // Defer so the effect body never calls setState synchronously (the async
    // load only settles after a microtask anyway); mirrors the messages
    // identity provider's bootstrap.
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const confirmReset = useCallback(async () => {
    if (!userId) {
      return;
    }
    await resetMessageIdentity();
    // Drop the stale device-local key so the next messages visit provisions a
    // fresh identity.
    await clearStoredPrivateKey(userId);
    await load();
    toast({
      description:
        "A new messages key will be created next time you open Messages",
      title: "Messages reset",
    });
  }, [load, userId]);

  const enabled = state === "enabled";
  return (
    <SettingsCard className="min-w-0 space-y-4 md:col-span-2 lg:col-span-4">
      <SettingsCardHeading
        description="Access your encrypted messages on a new device."
        icon={KeyRound}
        title="Message recovery"
      />
      <div
        className={`${SETTINGS_SUBCARD_CLASS} flex flex-wrap items-center gap-3 p-4`}
        aria-live="polite"
      >
        {enabled ? <ShieldCheck className="text-primary size-5" /> : null}
        <div className="min-w-0 flex-1 basis-44 space-y-1">
          <p className="text-sm font-medium">{recoveryLabels[state]}</p>
          {enabled ? (
            <p className="text-muted-foreground text-sm">
              Open Messages on your new device to restore access. You don’t need
              a recovery code.
            </p>
          ) : null}
          {state === "not-set-up" ? (
            <p className="text-muted-foreground text-sm">
              Open Messages once to set up encryption and automatic recovery.
            </p>
          ) : null}
        </div>
        {state === "unavailable" ? (
          <Button
            type="button"
            variant="premium-neutral"
            size="sm"
            onClick={() => {
              setState("loading");
              void load();
            }}
          >
            <RefreshCw />
            Retry
          </Button>
        ) : null}
      </div>
      {enabled ? (
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 basis-52 space-y-1">
            <p className="text-sm font-medium">Reset message key</p>
            <p className="text-muted-foreground text-sm">
              You’ll permanently lose access to earlier messages.
            </p>
          </div>
          <Button
            className="btn-3d-danger rounded-full"
            size="sm"
            onClick={() => setResetOpen(true)}
            type="button"
            variant="ghost"
          >
            <ShieldAlert />
            Reset key
          </Button>
        </div>
      ) : null}
      {enabled && userId ? <PortableIdentity userId={userId} /> : null}
      {userId ? <ReceiveChatArchive userId={userId} key={userId} /> : null}
      <ResetIdentityDialog
        onConfirm={confirmReset}
        onOpenChange={setResetOpen}
        open={resetOpen}
      />
    </SettingsCard>
  );
}
