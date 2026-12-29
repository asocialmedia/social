"use client";

import type { FeedSource } from "@asm/protocols/discovery";
import { Brain, Check, ChevronDown, Settings2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useSyncExternalStore } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { FeedSettingsMenu } from "@/components/home/feedview/feed-settings-menu";
import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { MastodonIcon } from "@/components/protocols/mastodon-icon";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { cn } from "@/lib/utils";
import { useFeedSourceStore } from "@/store/feed-source-store";

import {
  AllNetworksMark,
  AsmMark,
  ORANGE_FILL,
  SourceOptions,
} from "./source-options";
import type { SourceOption } from "./source-options";

const SOURCE_OPTIONS: SourceOption<FeedSource>[] = [
  {
    description: "asocialmedia, Bluesky and Mastodon",
    label: "All networks",
    mark: <AllNetworksMark />,
    value: "all",
  },
  {
    description: "Local communities and posts",
    label: "asocialmedia",
    mark: <AsmMark />,
    fill: ORANGE_FILL,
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
    fill: "bluesky-3d-surface text-white",
    value: "bluesky",
  },
  {
    description: "Public posts from the Fediverse",
    label: "Mastodon",
    value: "mastodon",
    idleTone: "text-[#6364ff]",
    mark: <MastodonIcon />,
    selectedMark: <MastodonIcon reversed />,
    fill: "mastodon-3d-surface text-white",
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

export function FeedSourceMenu({
  following,
  sidebar = false,
  home = sidebar,
}: {
  following: boolean;
  sidebar?: boolean;
  home?: boolean;
}) {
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
      attached={sidebar}
      title={home ? "Feed tuning" : "Select network"}
      label={`Feed settings, source: ${activeSource}`}
      trigger={
        sidebar ? (
          <button
            type="button"
            className="btn-3d-surface flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-2xl px-3 py-1.5 text-left aria-expanded:rounded-b-none!"
            aria-label={`Feed settings, source: ${activeSource}`}
          >
            <Settings2 className="size-4 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm leading-tight font-medium">
                Feed tuning
              </span>
              <span className="text-muted-foreground truncate text-xs">
                {
                  SOURCE_OPTIONS.find((option) => option.value === activeSource)
                    ?.label
                }
              </span>
            </span>
            <ChevronDown className="size-4 shrink-0 transition-transform [[aria-expanded=true]_&]:rotate-180" />
          </button>
        ) : undefined
      }
      isCustomized={isCustomized}
      onReset={handleReset}
    >
      {home && user ? (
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

      {home && user ? (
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
      <SourceOptions
        activeSource={activeSource}
        onChange={setSource}
        options={SOURCE_OPTIONS}
      />

      {following ? (
        <p className="text-muted-foreground mt-2 px-1 text-[11px] leading-snug">
          Following shows asocialmedia, Bluesky and Mastodon accounts you follow
          here.
        </p>
      ) : null}
    </FeedSettingsMenu>
  );
}
