"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@asm/ui/shadui/alert-dialog";
import { Button } from "@asm/ui/shadui/button";
import { useCallback, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { toast } from "@/lib/gooey-toast";

import { MessagesErrorState } from "./messages-error-state";
import { PortableIdentity } from "./portable-identity";

// Confirmation for the destructive "start over" path. Shared by the locked
// screen and the settings recovery card so the warning copy cannot drift
// between the two entries. Explains exactly what is lost (this account's old
// messages) and what is not (the other person's copy).
export function ResetIdentityDialog({
  onConfirm,
  onOpenChange,
  open,
}: {
  onConfirm: () => Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  const [busy, setBusy] = useState(false);

  const confirm = useCallback(async () => {
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (error) {
      toast({
        description:
          error instanceof Error ? error.message : "Couldn't reset messages",
        title: "Reset failed",
        variant: "destructive",
      });
    }
    setBusy(false);
  }, [onConfirm, onOpenChange]);

  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Start messages over?</AlertDialogTitle>
          <AlertDialogDescription>
            You&apos;ll get a new messages key. Messages sent or received before
            this point can no longer be read on your account — they stay on the
            other person&apos;s device and are not deleted. This can&apos;t be
            undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel
            className="btn-3d-gray rounded-full"
            disabled={busy}
          >
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            variant="ghost"
            className="btn-3d-danger rounded-full"
            disabled={busy}
            onClick={(event) => {
              // Keep the dialog mounted until the async reset resolves so the
              // busy state is visible and a failure can surface as a toast.
              event.preventDefault();
              void confirm();
            }}
          >
            {busy ? "Resetting…" : "Reset messages"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// Try a matching offline backup before offering a destructive reset.
export function MessageIdentityLocked({
  onReset,
}: {
  onReset: () => Promise<void>;
}) {
  const { user } = useSession();
  const [resetOpen, setResetOpen] = useState(false);

  return (
    <div className="border-border/60 flex min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] sm:border-x">
      {user?.id ? <PortableIdentity userId={user.id} restoreOnly /> : null}
      <MessagesErrorState
        message="This device couldn't read your messages key. Starting over creates a new key — messages from before will no longer be readable to you, but they remain readable to the other person."
        action={
          <Button
            onClick={() => setResetOpen(true)}
            type="button"
            variant="premium"
          >
            Start over
          </Button>
        }
      />

      <ResetIdentityDialog
        onConfirm={onReset}
        onOpenChange={setResetOpen}
        open={resetOpen}
      />
    </div>
  );
}
