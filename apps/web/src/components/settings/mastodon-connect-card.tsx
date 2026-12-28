"use client";

import { mastodonInstance } from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { useQuery } from "@tanstack/react-query";
import { Globe } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { z } from "zod";

import { SettingsCard, SettingsCardHeading } from "./settings-section-card";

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
  return (
    <SettingsCard
      className="scroll-mt-24 space-y-4"
      id="settings-mastodon-connection"
    >
      <SettingsCardHeading
        icon={Globe}
        title="Mastodon"
        description={
          linked
            ? `Connected as @${account.data?.handle}`
            : "Use your home server to favourite, boost, follow and reply on Mastodon."
        }
      />
      {account.isError ? (
        <Button
          variant="premium"
          onClick={() => {
            void account.refetch();
          }}
        >
          Retry connection check
        </Button>
      ) : null}
      {account.data ? (
        <div className="flex flex-wrap items-center gap-3">
          {linked ? null : (
            <Input
              className="min-w-44 flex-1"
              aria-label="Mastodon server domain"
              placeholder="mastodon.social"
              value={instance}
              autoCapitalize="none"
              maxLength={253}
              onChange={(event) => setInstance(event.target.value)}
            />
          )}
          <Button
            variant="premium"
            type="button"
            disabled={busy || (!linked && (!emailVerified || !host))}
            onClick={() => {
              void update();
            }}
          >
            {linked ? "Disconnect Mastodon" : "Connect Mastodon"}
          </Button>
        </div>
      ) : null}
      {!linked && !emailVerified ? (
        <p className="text-muted-foreground text-sm">
          Verify your ASM email before linking.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          Couldn’t update your connection. Check your server and try again.
        </p>
      ) : null}
    </SettingsCard>
  );
}
