"use client";
import { Button } from "@asm/ui/shadui/button";
import { Label } from "@asm/ui/shadui/label";
import { Switch } from "@asm/ui/shadui/switch";
import { Eye } from "lucide-react";
import { useSyncExternalStore, useState } from "react";

import {
  collectionEnabled,
  setCollection,
  subscribePrivacy,
} from "@/lib/privacy-preferences";
import { cn } from "@/lib/utils";

import {
  ORANGE_GRADIENT_CLASS,
  SettingsCard,
  SettingsCardHeading,
} from "./settings-section-card";

const ACTION_BUTTON_CLASS = cn(
  "h-10 rounded-xl px-5 font-semibold",
  ORANGE_GRADIENT_CLASS,
  "hover:from-[#ffa629] hover:to-[#f56a14] active:translate-y-px"
);

const choices = [
  {
    key: "recommendations",
    label: "Share viewing activity for recommendations",
    description:
      "Send impressions, watch time and skips. Your votes, follows and explicit feedback still apply.",
  },
  {
    key: "onlineChatSearch",
    label: "Allow online chat search",
    description:
      "Turn off to filter loaded chat names in the inbox and search saved messages inside each chat. Inbox queries won’t be sent to profile or message search. Starting a new chat still uses online lookup.",
  },
  {
    key: "searchMetrics",
    label: "Share chat search performance",
    description:
      "Send sampled timing and reliability metrics. Search queries are excluded.",
  },
] as const;

export function ActivityPrivacyCard() {
  const recommendations = useSyncExternalStore(
    subscribePrivacy,
    () => collectionEnabled("recommendations"),
    () => null
  );
  const searchMetrics = useSyncExternalStore(
    subscribePrivacy,
    () => collectionEnabled("searchMetrics"),
    () => null
  );
  const onlineChatSearch = useSyncExternalStore(
    subscribePrivacy,
    () => collectionEnabled("onlineChatSearch"),
    () => null
  );
  const settings = { recommendations, onlineChatSearch, searchMetrics };
  const [status, setStatus] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  async function clearHistory() {
    setBusy(true);
    try {
      const result = await fetch("/api/recommendations/events", {
        method: "DELETE",
      });
      setStatus(
        result.ok
          ? "Viewing history cleared."
          : "Couldn’t clear viewing history. Try again."
      );
    } catch {
      setStatus("Couldn’t clear viewing history. Try again.");
    }
    setBusy(false);
    setConfirming(false);
  }
  return (
    <SettingsCard className="flex flex-col gap-5" id="settings-activity">
      <SettingsCardHeading
        icon={Eye}
        title="Activity and recommendations"
        description="These sharing choices apply to everyone using this browser."
      />
      {choices.map(({ key, label, description }) => (
        <div className="flex items-center justify-between gap-4" key={key}>
          <div>
            <Label htmlFor={key}>{label}</Label>
            <p className="text-muted-foreground mt-1 text-sm">{description}</p>
          </div>
          <Switch
            id={key}
            disabled={settings[key] === null}
            checked={settings[key] ?? false}
            onCheckedChange={(value) => {
              try {
                setCollection(key, value);
                setStatus("");
              } catch {
                setStatus("This browser blocked saving your choice.");
              }
            }}
          />
        </div>
      ))}
      <div className="border-border/60 flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <p className="text-sm font-medium">
            Clear recommendation viewing history
          </p>
          <p className="text-muted-foreground mt-1 text-sm">
            Delete past viewing signals for Asocialmedia posts across your
            account. This keeps your likes, hidden posts and network profiles.
            New activity may still be recorded.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {confirming ? (
            <>
              <Button
                className="px-4"
                variant="danger-clean"
                disabled={busy}
                onClick={clearHistory}
              >
                Delete history
              </Button>
              <Button
                className="px-4"
                variant="surface"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              className={ACTION_BUTTON_CLASS}
              type="button"
              onClick={() => {
                setStatus("");
                setConfirming(true);
              }}
            >
              Clear history
            </Button>
          )}
        </div>
      </div>
      <output className="text-muted-foreground text-sm empty:hidden">
        {status}
      </output>
    </SettingsCard>
  );
}
