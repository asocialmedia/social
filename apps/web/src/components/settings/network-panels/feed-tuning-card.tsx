"use client";

import type {
  FeedSource,
  NetworkPreferences,
  NetworkSettings,
} from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import asmLogo from "@assets/asm.png";
import {
  ArrowUpRight,
  Brain,
  Check,
  RotateCcw,
  Rss,
  SlidersHorizontal,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";

import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { MastodonIcon } from "@/components/protocols/mastodon-icon";
import {
  ORANGE_GRADIENT_CLASS,
  SettingsCard,
  SettingsCardHeading,
} from "@/components/settings/settings-section-card";
import { cn } from "@/lib/utils";
import { useFeedSourceStore } from "@/store/feed-source-store";

const MASTODON_FILL = "mastodon-3d-surface text-white";
const BLUESKY_FILL = "bluesky-3d-surface text-white";
const ASM_IDLE_TILE =
  "bg-linear-to-b from-white to-[#f3f4f6] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.9),0_0_0_1px_rgba(0,0,0,0.08),0_1px_3px_rgba(0,0,0,0.08)]";

// Two interlocking rings stand for all networks in one stream.
function AllNetworksMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={cn("size-5", className)}
      fill="none"
      viewBox="0 0 16 16"
    >
      <circle cx="6.3" cy="8" r="4.3" stroke="currentColor" strokeWidth="1.5" />
      <circle
        cx="9.7"
        cy="8"
        opacity="0.55"
        r="4.3"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

interface SourceCardSpec {
  value: FeedSource;
  label: string;
  description: string;
  selectedSurface: string;
  selectedIconTile: string;
  idleIconTile: string;
  renderIcon: (selected: boolean) => ReactNode;
}

const SOURCE_CARDS: readonly SourceCardSpec[] = [
  {
    description: "asocialmedia, Bluesky, Mastodon and RSS",
    idleIconTile: "chip-3d-raised text-foreground",
    label: "All networks",
    renderIcon: () => <AllNetworksMark className="size-5" />,
    selectedIconTile: "chip-3d-on-brand text-white",
    selectedSurface:
      "bg-linear-to-b from-[#3f3f46] to-[#18181b] text-white border border-white/25 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.22),inset_0_1.5px_2px_rgba(255,255,255,0.3),0_1px_2px_rgba(0,0,0,0.22),0_4px_10px_-2px_rgba(0,0,0,0.3)]",
    value: "all",
  },
  {
    description: "Local communities and posts",
    idleIconTile: ASM_IDLE_TILE,
    label: "asocialmedia",
    renderIcon: () => (
      <Image
        alt=""
        className="size-6 object-contain"
        height={24}
        src={asmLogo}
        width={24}
      />
    ),
    selectedIconTile: ASM_IDLE_TILE,
    selectedSurface: ORANGE_GRADIENT_CLASS,
    value: "asm",
  },
  {
    description: "Public AT Protocol discovery",
    idleIconTile: BLUESKY_FILL,
    label: "Bluesky",
    renderIcon: () => (
      <BlueskyIcon className="size-5 text-white" tooltip={false} />
    ),
    selectedIconTile: "chip-3d-on-brand text-white",
    selectedSurface: BLUESKY_FILL,
    value: "bluesky",
  },
  {
    description: "Public posts from the Fediverse",
    label: "Mastodon",
    value: "mastodon",
    idleIconTile: MASTODON_FILL,
    renderIcon: () => <MastodonIcon reversed />,
    selectedIconTile: "chip-3d-on-brand text-white",
    selectedSurface: MASTODON_FILL,
  },
];

const subscribe = () => () => {
  // Hydration detection does not need a live subscription.
};

function useMounted(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false
  );
}

interface FeedTuningCardProps {
  onManageProfiles: () => void;
  persona: NetworkSettings["persona"];
  preferences: NetworkPreferences;
  ready: boolean;
  save: (preferences: NetworkPreferences) => void;
}

export default function FeedTuningCard({
  onManageProfiles,
  persona,
  preferences,
  ready,
  save,
}: FeedTuningCardProps) {
  const mounted = useMounted();
  const source = useFeedSourceStore((state) => state.source);
  const setSource = useFeedSourceStore((state) => state.setSource);
  const activeSource: FeedSource = mounted ? source : "all";
  const activeProfile = preferences.profiles.find(
    (entry) => entry.id === preferences.activeProfileId
  );

  return (
    <SettingsCard className="space-y-5" id="settings-feed-tuning">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <SettingsCardHeading
          description="Pick which networks fill your home feed and switch your active recommendation profile."
          icon={SlidersHorizontal}
          title="Feed tuning"
        />
        {activeSource === "all" ? null : (
          <Button
            className="h-8 shrink-0 self-start px-3 text-xs font-medium"
            onClick={() => setSource("all")}
            type="button"
            variant="surface"
          >
            <RotateCcw aria-hidden="true" className="size-3.5" />
            Reset
          </Button>
        )}
      </div>

      <fieldset
        aria-label="Feed source"
        className="grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2 lg:grid-cols-3"
      >
        {SOURCE_CARDS.map((card) => {
          const isSelected = activeSource === card.value;
          return (
            <button
              aria-pressed={isSelected}
              className={cn(
                "focus-visible:ring-ring flex h-full cursor-pointer flex-col gap-3 rounded-2xl! p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none active:translate-y-px",
                isSelected
                  ? card.selectedSurface
                  : "surface-3d hover:border-foreground/20"
              )}
              key={card.value}
              onClick={() => setSource(card.value)}
              type="button"
            >
              <span className="flex w-full items-center justify-between gap-2.5">
                <span className="flex min-w-0 items-center gap-3">
                  <span
                    className={cn(
                      "flex size-10 shrink-0 items-center justify-center rounded-xl",
                      isSelected ? card.selectedIconTile : card.idleIconTile
                    )}
                  >
                    {card.renderIcon(isSelected)}
                  </span>
                  <span className="truncate text-sm font-semibold">
                    {card.label}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full",
                    isSelected
                      ? "chip-3d-on-brand text-white"
                      : "border-border/70 border"
                  )}
                >
                  {isSelected ? (
                    <Check className="size-3.5" strokeWidth={3} />
                  ) : null}
                </span>
              </span>
              <span
                className={cn(
                  "block text-xs leading-relaxed",
                  isSelected ? "text-white/85" : "text-muted-foreground"
                )}
              >
                {card.description}
              </span>
            </button>
          );
        })}
        <Link
          className="surface-3d hover:border-foreground/20 focus-visible:ring-ring flex h-full flex-col gap-3 rounded-2xl! p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none active:translate-y-px"
          href="/world"
        >
          <span className="flex w-full items-center justify-between gap-2.5">
            <span className="flex min-w-0 items-center gap-3">
              <span
                className={cn(
                  "flex size-10 shrink-0 items-center justify-center rounded-xl",
                  ORANGE_GRADIENT_CLASS
                )}
              >
                <Rss
                  aria-hidden="true"
                  className="size-5 text-white"
                  strokeWidth={2.5}
                />
              </span>
              <span className="truncate text-sm font-semibold">RSS feeds</span>
            </span>
            <span
              aria-hidden="true"
              className="border-border/70 text-muted-foreground flex size-6 shrink-0 items-center justify-center rounded-full border"
            >
              <ArrowUpRight className="size-3.5" />
            </span>
          </span>
          <span className="text-muted-foreground block text-xs leading-relaxed">
            News and publisher feeds on World
          </span>
        </Link>
      </fieldset>

      <fieldset className="border-border/60 min-w-0 space-y-2.5 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <legend className="text-muted-foreground flex items-center gap-1.5 text-xs font-semibold">
            <Brain aria-hidden="true" className="size-3.5 shrink-0" />
            Recommendation profile
          </legend>
          <button
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
            onClick={onManageProfiles}
            type="button"
          >
            Manage
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {preferences.profiles.map((profile) => {
            const active = profile.id === preferences.activeProfileId;
            return (
              <button
                aria-pressed={active}
                className={cn(
                  "focus-visible:ring-ring flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50",
                  active
                    ? ORANGE_GRADIENT_CLASS
                    : "chip-3d-raised text-foreground hover:brightness-110"
                )}
                disabled={!ready}
                key={profile.id}
                onClick={() => {
                  if (!active) {
                    save({
                      ...preferences,
                      activeProfileId: profile.id,
                    });
                  }
                }}
                type="button"
              >
                {active ? (
                  <Check
                    aria-hidden="true"
                    className="size-3.5"
                    strokeWidth={3}
                  />
                ) : null}
                {profile.name}
              </button>
            );
          })}
        </div>

        <p className="text-muted-foreground text-xs leading-relaxed">
          {activeProfile
            ? `${activeProfile.interests.length} ${activeProfile.interests.length === 1 ? "interest" : "interests"}`
            : "No interests yet"}
          {persona.signalCount > 0
            ? ` · learning from ${persona.signalCount} recent interactions`
            : " · learning starts as you browse"}
        </p>
      </fieldset>
    </SettingsCard>
  );
}
