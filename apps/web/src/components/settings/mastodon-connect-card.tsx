"use client";

import { mastodonInstance } from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@asm/ui/shadui/dialog";
import { Input } from "@asm/ui/shadui/input";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Globe, Unlink } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { FaMastodon } from "react-icons/fa6";
import { z } from "zod";

import { NetworkConnectionCard } from "./network-connection-card";

const path = "/api/protocols/mastodon/oauth";
export function MastodonConnectCard({
  userId,
  emailVerified,
}: {
  userId: string;
  emailVerified: boolean;
}) {
  const [instance, setInstance] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const params = useSearchParams();
  const [error, setError] = useState(params.get("mastodon") === "error");
  const account = useQuery({
    queryKey: ["mastodon-connection", userId],
    queryFn: async ({ signal }) => {
      const response = await fetch(path, { signal });
      if (!response.ok) {
        throw new Error("Account unavailable");
      }
      return z
        .object({ connected: z.boolean(), handle: z.string() })
        .parse(await response.json());
    },
  });
  const linked = account.data?.connected;
  const host = mastodonInstance.safeParse(instance.trim().toLowerCase()).data;
  async function update() {
    setBusy(true);
    setError(false);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          linked ? { action: "unlink" } : { action: "link", instance: host }
        ),
      });
      if (!response.ok) {
        setError(true);
        setBusy(false);
        return;
      }
      if (linked) {
        await account.refetch();
      } else {
        window.location.assign(
          z.object({ url: z.url() }).parse(await response.json()).url
        );
      }
    } catch {
      setError(true);
    }
    setBusy(false);
  }
  let status = linked ? "Active" : "Unlinked";
  if (account.isPending) {
    status = "Checking…";
  }
  if (account.isError) {
    status = "Unavailable";
  }
  const failure = (
    <p role="alert" className="text-sm">
      Couldn’t update your connection. Check your server and try again.
    </p>
  );
  return (
    <>
      <NetworkConnectionCard
        provider="Mastodon"
        icon={<FaMastodon className="size-6 text-white drop-shadow-xs" />}
        description="Use your home server to interact with people across the Fediverse."
        isConnected={Boolean(linked)}
        connectionStatus={status}
        hasVerifiedEmail={emailVerified}
      >
        <div className="flex flex-col gap-4 border-t border-white/20 pt-4 sm:flex-row sm:items-center sm:justify-between">
          {linked ? (
            <div className="flex min-w-0 flex-col">
              <span className="text-xs font-semibold tracking-wider text-white/75 uppercase">
                Linked Mastodon handle
              </span>
              <span className="font-mono text-base font-bold wrap-anywhere sm:text-lg">
                @{account.data?.handle}
              </span>
            </div>
          ) : (
            <p className="max-w-xl text-xs leading-relaxed text-white/85 sm:text-sm">
              Favourite and boost posts, follow authors and reply publicly from
              your Mastodon account. Your ASM follows stay separate.
            </p>
          )}
          {account.isError ? (
            <Button
              variant="on-brand"
              type="button"
              className="h-10 shrink-0 px-6 text-[#563acc] sm:self-center"
              onClick={() => {
                void account.refetch();
              }}
            >
              Retry connection check
            </Button>
          ) : null}
          {!account.isError && linked ? (
            <button
              type="button"
              className="btn-3d-danger inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold"
              disabled={busy}
              onClick={() => {
                void update();
              }}
            >
              <Unlink className="size-3.5" />
              {busy ? "Disconnecting…" : "Disconnect"}
            </button>
          ) : null}
          {!account.isError && !linked ? (
            <Button
              variant="on-brand"
              type="button"
              className="h-10 shrink-0 px-6 text-[#563acc] sm:self-center"
              disabled={!account.data || !emailVerified}
              onClick={() => {
                setError(false);
                setOpen(true);
              }}
            >
              <FaMastodon className="size-4" />
              Connect Mastodon
            </Button>
          ) : null}
        </div>
        {error && !open ? failure : null}
      </NetworkConnectionCard>
      <Dialog
        open={open && !linked}
        onOpenChange={(next) => {
          if (!busy) {
            setOpen(next);
            setError(false);
          }
        }}
      >
        <DialogContent className="max-w-md rounded-2xl! p-6">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2.5 text-base sm:text-lg">
              <span className="mastodon-3d-surface flex size-8 shrink-0 items-center justify-center rounded-xl">
                <FaMastodon className="size-4" />
              </span>
              Connect Mastodon
            </DialogTitle>
            <DialogDescription>
              Enter the server where you signed up. You’ll review permissions
              and sign in there.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (host && emailVerified && !busy) {
                void update();
              }
            }}
          >
            <div className="space-y-2">
              <label
                htmlFor="mastodon-instance"
                className="text-sm font-semibold"
              >
                Home server
              </label>
              <div className="relative">
                <Globe className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4" />
                <Input
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="h-10 pl-9"
                  id="mastodon-instance"
                  placeholder="mastodon.social"
                  required
                  spellCheck={false}
                  value={instance}
                  disabled={busy}
                  maxLength={253}
                  onChange={(event) => {
                    setInstance(event.target.value);
                    setError(false);
                  }}
                />
              </div>
              <p className="text-muted-foreground text-xs">
                For @alex@mastodon.social, enter mastodon.social.
              </p>
            </div>
            {error ? failure : null}
            <DialogFooter>
              <Button
                type="button"
                variant="surface"
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <button
                type="submit"
                className="btn-3d-mastodon inline-flex h-9 items-center justify-center gap-2 rounded-full px-4 text-sm"
                disabled={!host || busy || !emailVerified}
              >
                {busy ? "Connecting…" : "Continue to Mastodon"}
                <ArrowRight className="size-4" />
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
