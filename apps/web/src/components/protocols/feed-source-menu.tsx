"use client";

import type { FeedSource } from "@asm/protocols/discovery";
import asmLogo from "@assets/asm.png";
import { Brain, Check } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type React from "react";
import { useCallback, useSyncExternalStore } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { FeedSettingsMenu } from "@/components/home/feedview/feed-settings-menu";
import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { MastodonIcon } from "@/components/protocols/mastodon-icon";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { cn } from "@/lib/utils";
import { useFeedSourceStore } from "@/store/feed-source-store";

// Filled selections reuse the app's brand surfaces so the menu looks like the
// rest of the UI: orange for asocialmedia, Bluesky blue for the bridge.
const ORANGE_FILL =
  "orange-3d-surface bg-linear-to-b from-[#ff9500] to-[#e65500] text-white";
const MASTODON_FILL = "mastodon-3d-surface text-white";
const BLUESKY_FILL = "bluesky-3d-surface text-white";

interface SourceOption {
  value: FeedSource;
  label: string;
  description: string;
  mark: React.ReactNode;
  // Tone the bare mark wears on an unselected row, so it keeps its brand colour
  // without the row's muted text colour bleeding into it.
  idleTone?: string;
  // The asm logo keeps its brand orange on neutral rows and flips to a white
  // silhouette on the filled orange row.
  whiteOnFill?: boolean;
}

// Two interlocking rings stand for "both networks in one stream".
const AllNetworksMark = () => (
  <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 16 16">
    <circle cx="6.3" cy="8" r="4.3" stroke="currentColor" strokeWidth="1.5" />
    <circle
      cx="9.7"
      cy="8"
      opacity="0.5"
      r="4.3"
      stroke="currentColor"
      strokeWidth="1.5"
    />
  </svg>
);

const SOURCE_OPTIONS: SourceOption[] = [
  {
    description: "asocialmedia, Bluesky and Mastodon",
    label: "All networks",
    mark: <AllNetworksMark />,
    value: "all",
  },
  {
    description: "Local communities and posts",
    label: "asocialmedia",
    mark: <Image alt="" className="h-4 w-auto" src={asmLogo} />,
    value: "asm",
    whiteOnFill: true,
  },
  {
    description: "Public AT Protocol discovery",
    // text-current makes the mark inherit the row's tone. Without it the icon's
    // own text-sky-500 wins and the butterfly stays dark on its own blue fill.
    idleTone: "text-sky-500",
    label: "Bluesky",
    mark: <BlueskyIcon className="size-4 text-current" tooltip={false} />,
    value: "bluesky",
  },
  {
    description: "Public posts from the Fediverse",
    label: "Mastodon",
    value: "mastodon",
    idleTone: "text-[#6364ff]",
    mark: <MastodonIcon />,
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

export function FeedSourceMenu({ following }: { following: boolean }) {
  const { user } = useSession();
  const network = useNetworkSettings({ optimistic: true });
  const mounted = useMounted();
  const source = useFeedSourceStore((state) => state.source);
  const setSource = useFeedSourceStore((state) => state.setSource);

  // During SSR and initial hydration, align to the default store state to avoid
  // hydration mismatches when local storage contains persisted user choices.
  let activeSource: FeedSource = "all";
  if (mounted) {
    activeSource = source;
  }

  const isCustomized = mounted && source !== "all";

  const handleReset = useCallback(() => {
    setSource("all");
  }, [setSource]);

  const activeProfile = network.settings.preferences.profiles.find(
    (profile) => profile.id === network.settings.preferences.activeProfileId
  );

  return (
    <FeedSettingsMenu
      label={`Feed settings, source: ${activeSource}`}
      isCustomized={isCustomized}
      onReset={handleReset}
    >
      {user ? (
        <fieldset className="border-border/60 mb-2 min-w-0 space-y-2 border-b px-1 pt-1 pb-3">
          {/* A legend must be the fieldset's own child to be announced with
                the group. Floating it lets the Manage link share its row without
                wrapping the legend, which would strip it of that association. */}
          <legend className="text-muted-foreground float-left flex min-w-0 items-center gap-1.5 text-[11px] font-semibold">
            <Brain aria-hidden className="size-3.5 shrink-0" />
            Recommendation profile
          </legend>
          <Link
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring float-right rounded-md px-1 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-hidden"
            href="/settings?tab=network&section=profiles"
          >
            Manage
          </Link>
          <div className="clear-both" />

          {/* The active profile is a filled brand pill, the rest sit a step
                above the panel. Selection reads from the fill rather than from
                a tinted label, which is the same rule the source rows below
                follow, so the whole menu speaks one language. */}
          <div className="flex flex-wrap gap-1.5">
            {network.settings.preferences.profiles.map((profile) => {
              const active =
                profile.id === network.settings.preferences.activeProfileId;
              return (
                <button
                  aria-pressed={active}
                  className={cn(
                    "focus-visible:ring-ring flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-hidden disabled:opacity-50",
                    active
                      ? ORANGE_FILL
                      : "chip-3d-raised text-foreground hover:brightness-110"
                  )}
                  disabled={!network.ready}
                  key={profile.id}
                  onClick={() =>
                    !active &&
                    network.save({
                      ...network.settings.preferences,
                      activeProfileId: profile.id,
                    })
                  }
                  type="button"
                >
                  {active ? (
                    <Check aria-hidden className="size-3" strokeWidth={3} />
                  ) : null}
                  {profile.name}
                </button>
              );
            })}
          </div>

          <p className="text-muted-foreground text-[11px] leading-snug">
            {network.ready ? (
              <>
                {activeProfile
                  ? `${activeProfile.interests.length} ${activeProfile.interests.length === 1 ? "interest" : "interests"}`
                  : "No interests yet"}
                {network.settings.persona.signalCount > 0
                  ? ` · learning from ${network.settings.persona.signalCount} recent interactions`
                  : " · learning starts as you browse"}
              </>
            ) : (
              "Loading profiles…"
            )}
          </p>
        </fieldset>
      ) : null}

      {user ? (
        <Link
          href="/network/bluesky/feeds"
          className="pill-3d-hover mb-2 flex items-center gap-2 rounded-xl px-2 py-2 text-xs font-semibold"
        >
          <BlueskyIcon className="size-4 text-sky-500" tooltip={false} />
          Feeds and Starter Packs{" "}
          {network.settings.preferences.blueskyFeeds?.length
            ? `(${network.settings.preferences.blueskyFeeds.length})`
            : ""}
        </Link>
      ) : null}
      <div className="flex flex-col gap-1.5">
        {SOURCE_OPTIONS.map((opt) => {
          const isSelected = activeSource === opt.value;
          let fill: string | null = null;
          if (opt.value === "asm") {
            fill = ORANGE_FILL;
          } else if (opt.value === "bluesky") {
            fill = BLUESKY_FILL;
          } else if (opt.value === "mastodon") {
            fill = MASTODON_FILL;
          }

          let rowSkin = "text-foreground group sidebar-row-hover";
          if (isSelected) {
            // The neutral "All networks" selection sits a step above the panel
            // (bg-card) so it still reads as chosen on the dark theme, where a
            // plain surface-3d fill matches the panel exactly.
            rowSkin = fill ?? "surface-3d bg-card text-foreground";
          }

          return (
            <button
              key={opt.value}
              aria-pressed={isSelected}
              className={cn(
                "focus-visible:ring-ring flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left focus-visible:ring-2 focus-visible:outline-none",
                "active:translate-y-px",
                rowSkin
              )}
              onClick={() => setSource(opt.value)}
              type="button"
            >
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center",
                  isSelected
                    ? ""
                    : cn(
                        // Brand marks keep their own colour on hover, the same
                        // way the trending rows do; neutral glyphs inherit.
                        opt.idleTone ??
                          "text-muted-foreground transition-colors group-hover:text-inherit"
                      ),
                  isSelected && fill && opt.whiteOnFill
                    ? "brightness-0 invert"
                    : ""
                )}
              >
                {isSelected && opt.value === "mastodon" ? (
                  <MastodonIcon reversed />
                ) : (
                  opt.mark
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    "block truncate text-[13px] leading-tight font-semibold",
                    isSelected
                      ? ""
                      : "transition-colors group-hover:text-inherit"
                  )}
                >
                  {opt.label}
                </span>
                <span
                  className={cn(
                    "text-muted-foreground block truncate text-[11px] leading-tight",
                    isSelected && fill
                      ? "text-white/80"
                      : "transition-colors group-hover:text-inherit"
                  )}
                >
                  {opt.description}
                </span>
              </span>
              {isSelected ? (
                <Check
                  aria-hidden
                  className="size-4 shrink-0"
                  strokeWidth={3}
                />
              ) : null}
            </button>
          );
        })}
      </div>

      {following ? (
        <p className="text-muted-foreground mt-2 px-1 text-[11px] leading-snug">
          Following shows asocialmedia, Bluesky and Mastodon accounts you follow
          here.
        </p>
      ) : null}
    </FeedSettingsMenu>
  );
}
