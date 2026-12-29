"use client";

import {
  labelChoices,
  labelGroups,
  labelerDid,
} from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@asm/ui/shadui/dialog";
import { Input } from "@asm/ui/shadui/input";
import { Label } from "@asm/ui/shadui/label";
import { Switch } from "@asm/ui/shadui/switch";
import { Shield, Sparkles } from "lucide-react";
import { useState } from "react";

import type { NetworkPanelProps } from "./panel-props";
import { SettingsPanelSection } from "./settings-panel-section";
import { SettingsPill } from "./settings-pill";
import { TopicPicker } from "./topic-picker";

export default function ModerationPanel({
  persona,
  preferences,
  profile,
  save,
}: NetworkPanelProps) {
  const [confirming, setConfirming] = useState(false);
  const [labeler, setLabeler] = useState("");
  const overrides = preferences.blueskyLabels?.labelers ?? [];
  const newDid = labelerDid.safeParse(labeler).data;
  const valid = Boolean(
    newDid &&
    (overrides.length < 8 || overrides.some((item) => item.did === newDid))
  );
  const removeLabeler = (did: string) =>
    save({
      ...preferences,
      blueskyLabels: {
        ...preferences.blueskyLabels,
        labelers: overrides.filter((item) => item.did !== did),
      },
    });
  const updateLabeler = (visibility: (typeof labelChoices)[number]) => {
    if (!valid || !newDid) {
      return;
    }
    void save({
      ...preferences,
      blueskyLabels: {
        ...preferences.blueskyLabels,
        labelers: [
          ...overrides.filter((item) => item.did !== newDid),
          { did: newDid, visibility },
        ],
      },
    });
    setLabeler("");
  };
  const avoided = preferences.avoidedTopics;
  return (
    <>
      <SettingsPanelSection
        description={
          preferences.adultEligible
            ? "Media warnings still appear before content is revealed."
            : "Manage your private birthday in Settings → Account. Explicit content stays off unless you’re 18 or older."
        }
        icon={Shield}
        id="settings-network-explicit"
        title="Explicit content"
      >
        <div className="flex items-center justify-between gap-4 px-3">
          <Label
            className="flex-1 flex-col items-start gap-0 leading-normal"
            htmlFor="network-show-explicit"
          >
            Show explicit content (18+)
            <span className="text-muted-foreground mt-1 block text-xs font-normal">
              Enable only if you’re 18 or older. Off by default, and applies to
              Home, Explore, Gusts, and every profile.
            </span>
          </Label>
          <Switch
            disabled={!preferences.adultEligible}
            checked={preferences.showExplicitContent}
            id="network-show-explicit"
            onCheckedChange={(checked) => {
              if (checked) {
                setConfirming(true);
              } else {
                save({ ...preferences, showExplicitContent: false });
              }
            }}
          />
        </div>
        <Dialog open={confirming} onOpenChange={setConfirming}>
          <DialogContent className="rounded-[22px]! sm:max-w-md">
            <DialogTitle>Show explicit content?</DialogTitle>
            <DialogDescription>
              This preference applies across your devices. Only enable it if you
              are 18 or older. Media warnings will stay on.
            </DialogDescription>
            <div className="grid gap-2">
              <Button variant="surface" onClick={() => setConfirming(false)}>
                Keep hidden
              </Button>
              <Button
                variant="premium"
                onClick={() => {
                  setConfirming(false);
                  save({ ...preferences, showExplicitContent: true });
                }}
              >
                I’m 18 or older · Show content
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </SettingsPanelSection>

      <SettingsPanelSection
        icon={Shield}
        iconTone="bluesky"
        title="Bluesky labels"
        id="settings-network-bluesky-labels"
        description="Choose how labeled posts and profiles appear. Access restrictions and explicit content settings still apply."
      >
        <div className="divide-border divide-y">
          {labelGroups.map(({ key, title }) => (
            <div
              key={key}
              className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0"
            >
              <span className="text-sm font-medium">{title}</span>
              <fieldset
                aria-label={title}
                className="well-3d grid w-full max-w-60 grid-cols-3 gap-1 rounded-xl p-1"
              >
                {labelChoices.map((choice) => {
                  const selected =
                    (preferences.blueskyLabels?.[key] ?? "hide") === choice;
                  return (
                    <button
                      type="button"
                      key={choice}
                      aria-pressed={selected}
                      className={`h-8 rounded-lg text-xs font-semibold capitalize ${selected ? "segment-3d-bluesky" : "text-muted-foreground hover:text-foreground"}`}
                      onClick={() =>
                        save({
                          ...preferences,
                          blueskyLabels: {
                            ...preferences.blueskyLabels,
                            [key]: choice,
                          },
                        })
                      }
                    >
                      {choice}
                    </button>
                  );
                })}
              </fieldset>
            </div>
          ))}
        </div>
        <div className="well-3d space-y-3 rounded-xl p-3.5">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="bluesky-labeler" className="text-sm font-semibold">
              Labeler overrides
            </label>
            <span className="chip-3d text-muted-foreground rounded-full! px-2 py-1 text-xs">
              {overrides.length}/8
            </span>
          </div>
          {overrides.map((item) => (
            <div
              key={item.did}
              className="surface-3d flex items-center gap-2 rounded-xl! p-2.5 text-xs"
            >
              <span className="min-w-0 flex-1 wrap-anywhere">{item.did}</span>
              <span className="chip-3d rounded-full! px-2 py-1 font-medium capitalize">
                {item.visibility}
              </span>
              <Button
                type="button"
                size="sm"
                variant="surface"
                aria-label={`Remove ${item.did}`}
                onClick={() => removeLabeler(item.did)}
              >
                Remove
              </Button>
            </div>
          ))}
          <p className="text-muted-foreground text-xs">
            Enter a labeler’s DID to set a rule for its advisory labels.
          </p>
          <Input
            id="bluesky-labeler"
            aria-label="Labeler DID"
            placeholder="did:plc:…"
            value={labeler}
            maxLength={512}
            onChange={(event) => setLabeler(event.target.value)}
          />
          {labeler.trim() ? (
            <div className="flex flex-wrap gap-2">
              {labelChoices.map((choice) => (
                <Button
                  key={choice}
                  type="button"
                  className="flex-1 capitalize"
                  variant="surface"
                  disabled={!valid}
                  onClick={() => updateLabeler(choice)}
                >
                  {choice}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      </SettingsPanelSection>
      <SettingsPanelSection
        count={avoided.length ? `${avoided.length} of 64` : undefined}
        description="Hide matching topics and compound tags from every feed."
        icon={Sparkles}
        id="settings-network-avoid"
        title="Not interested"
      >
        <div className="space-y-4 px-3">
          <TopicPicker
            disabled={false}
            label="Topic to avoid"
            limit={64}
            onToggle={(topic) =>
              save({
                ...preferences,
                avoidedTopics: avoided.includes(topic)
                  ? avoided.filter((entry) => entry !== topic)
                  : [...avoided, topic].slice(0, 64),
              })
            }
            selected={avoided}
          />

          {avoided.length ? (
            <div aria-label="Avoided topics" className="flex flex-wrap gap-2">
              {avoided.map((topic) => (
                <SettingsPill
                  key={topic}
                  label={topic}
                  onRemove={() =>
                    save({
                      ...preferences,
                      avoidedTopics: avoided.filter((value) => value !== topic),
                    })
                  }
                />
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">
              Nothing hidden yet. A topic such as furry also hides furryart and
              similar tagged formats.
            </p>
          )}

          <div
            aria-live="polite"
            className="text-muted-foreground border-border/60 space-y-2 border-t pt-3 text-xs"
          >
            {persona.avoidedTopics.length ? (
              <p>
                Showing less in {profile.name} from mutes and downvotes:{" "}
                {persona.avoidedTopics.join(", ")}.
              </p>
            ) : (
              <p>
                Mutes, downvotes, and Not interested teach this profile what to
                show less of.
              </p>
            )}
            <p>
              Learned preferences fade over 30 days. Add a learned topic above
              to hide it explicitly.
            </p>
          </div>
        </div>
      </SettingsPanelSection>
    </>
  );
}
