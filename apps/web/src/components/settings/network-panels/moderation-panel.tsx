"use client";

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
  isSaving,
  persona,
  preferences,
  profile,
  save,
}: NetworkPanelProps) {
  const [birthday, setBirthday] = useState("");
  const locked = preferences.birthdayChangesLeft === 0;
  const birthdayHelp = `Enter the birthday of the person using this account. Only you can see it. ${
    preferences.birthdayChangesLeft === undefined
      ? "You can correct it twice after saving."
      : `Birthday saved. Corrections left: ${preferences.birthdayChangesLeft}.`
  }`;
  function saveBirthday() {
    void save({
      ...preferences,
      birthdayInput: birthday,
      showExplicitContent: false,
    });
    setBirthday("");
  }
  const [confirming, setConfirming] = useState(false);
  const avoided = preferences.avoidedTopics;
  return (
    <>
      <section className="surface-3d space-y-3 p-4">
        <Label htmlFor="account-birthday">Account birthday</Label>
        <p className="text-muted-foreground text-sm">{birthdayHelp}</p>
        {locked ? null : (
          <div className="flex flex-wrap items-center gap-3">
            <Input
              className="w-auto grow"
              type="date"
              id="account-birthday"
              value={birthday}
              onChange={(event) => setBirthday(event.target.value)}
            />
            <Button
              variant="premium"
              disabled={isSaving || !birthday}
              onClick={saveBirthday}
            >
              Save birthday
            </Button>
          </div>
        )}
      </section>
      <SettingsPanelSection
        description="Media warnings still appear before content is revealed."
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
              <Button
                variant="premium-neutral"
                onClick={() => setConfirming(false)}
              >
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
