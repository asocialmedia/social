"use client";

import { joinedAgoLabel } from "@asm/protocols/discovery";
import type {
  ExplorePeopleSourceFilter,
  ExplorePerson,
} from "@asm/protocols/discovery";
import { Input } from "@asm/ui/shadui/input";
import { Skeleton } from "@asm/ui/shadui/skeleton";
import asmLogo from "@assets/asm.png";
import {
  ChartNoAxesColumn,
  Clock,
  Search,
  UserPlus,
  UsersRound,
  X,
} from "lucide-react";
import Image from "next/image";
import { useRef } from "react";

import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { MastodonIcon } from "@/components/protocols/mastodon-icon";
import { cn, formatNumber } from "@/lib/utils";

import { PersonCardAvatar, PersonNetworkMark } from "./explore-people-card";

export function PeopleSourceMark({
  active = false,
  className,
  size = "sm",
  source,
}: {
  active?: boolean;
  className?: string;
  size?: "sm" | "md";
  source: ExplorePeopleSourceFilter;
}) {
  if (source === "asm") {
    return (
      <Image
        alt=""
        className={cn(
          "w-auto shrink-0",
          size === "md" ? "h-4" : "h-3.5",
          active && "brightness-0 invert",
          className
        )}
        src={asmLogo}
      />
    );
  }
  if (source === "mastodon") {
    return <MastodonIcon reversed={active} />;
  }
  if (source === "bluesky") {
    return (
      <BlueskyIcon
        className={cn(
          "shrink-0",
          size === "md" ? "size-4" : "size-3.5",
          active && "text-white",
          className
        )}
        tooltip={false}
      />
    );
  }
  return (
    <UsersRound
      aria-hidden
      className={cn(
        "shrink-0",
        size === "md" ? "size-4" : "size-3.5",
        className
      )}
    />
  );
}

export function PeopleSearchField({
  onQueryChange,
  query,
}: {
  onQueryChange: (value: string) => void;
  query: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="relative shrink-0">
      <Search
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
      />
      <Input
        aria-label="Search people"
        autoComplete="off"
        className="h-10 pr-10 pl-9 text-base sm:text-sm"
        maxLength={80}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onQueryChange("");
          }
        }}
        placeholder="Name, handle, or bio"
        ref={inputRef}
        type="text"
        value={query}
      />
      {query ? (
        <button
          aria-label="Clear search"
          className="text-muted-foreground hover:text-foreground absolute inset-y-0 right-0 grid w-10 cursor-pointer place-items-center"
          onClick={() => {
            onQueryChange("");
            inputRef.current?.focus();
          }}
          type="button"
        >
          <X aria-hidden className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

export function PeopleNewJoinsPanel({
  error = false,
  loading = false,
  onPreview,
  people,
  totalNewJoiners,
}: {
  error?: boolean;
  loading?: boolean;
  onPreview: (person: ExplorePerson) => void;
  people: readonly ExplorePerson[];
  totalNewJoiners: number;
}) {
  const subline =
    totalNewJoiners > people.length && people.length > 0
      ? `Last 7 days · ${people.length} shown`
      : "Last 7 days";
  let listBody: React.ReactNode;
  if (loading) {
    listBody = (
      <div className="space-y-2.5">
        {[0, 1, 2].map((index) => (
          <div className="flex items-center gap-2.5 py-1" key={index}>
            <Skeleton className="size-9 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-2/3 rounded-md" />
              <Skeleton className="h-2.5 w-1/2 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (error) {
    listBody = (
      <div className="well-3d rounded-xl px-3 py-4 text-center">
        <p className="text-muted-foreground text-xs">Unavailable right now.</p>
      </div>
    );
  } else if (people.length === 0) {
    listBody = (
      <div className="well-3d rounded-xl px-3 py-4 text-center">
        <p className="text-muted-foreground text-xs">
          No new joins in the last 7 days.
        </p>
      </div>
    );
  } else {
    listBody = (
      <div className="divide-border/50 -mx-1.5 divide-y">
        {people.map((person) => {
          const joinedLabel = joinedAgoLabel(person.joinedAt);
          return (
            <button
              aria-label={`Preview ${person.displayName}`}
              className="pill-3d-hover flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-1.5 py-2 text-left"
              key={`${person.source}:${person.id}`}
              onClick={() => onPreview(person)}
              type="button"
            >
              <PersonCardAvatar
                className="size-9 rounded-xl!"
                person={person}
                size={36}
              />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[13px] font-semibold">
                    {person.displayName}
                  </span>
                  <PersonNetworkMark source={person.source} />
                </span>
                {joinedLabel ? (
                  <span className="text-muted-foreground mt-0.5 flex items-center gap-1 text-[11px]">
                    <Clock aria-hidden className="size-3 shrink-0" />
                    Joined {joinedLabel}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <section
      aria-labelledby="explore-people-new-joins"
      className="surface-3d space-y-3 rounded-2xl! p-4"
    >
      <div className="flex items-center gap-2.5">
        <span className="orange-3d-surface grid size-9 shrink-0 place-items-center rounded-xl bg-linear-to-b from-[#ff9500] to-[#e65500] text-white">
          <UserPlus aria-hidden className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2
            className="truncate text-sm font-semibold"
            id="explore-people-new-joins"
          >
            New joins
          </h2>
          <p className="text-muted-foreground mt-0.5 text-[11px] leading-tight">
            {subline}
          </p>
        </div>
        {loading ? (
          <Skeleton className="h-6 w-9 shrink-0 rounded-full" />
        ) : null}
        {!loading && !error ? (
          <span
            className="chip-3d-raised shrink-0 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums"
            title={`${totalNewJoiners} joined in the last 7 days`}
          >
            <span className="sr-only">Total </span>
            {formatNumber(totalNewJoiners)}
          </span>
        ) : null}
      </div>

      {listBody}
    </section>
  );
}

export function PeopleSourceSplitPanel({
  asmCount,
  blueskyCount,
  mastodonCount,
  error = false,
  loading = false,
  total,
}: {
  asmCount: number;
  blueskyCount: number;
  mastodonCount: number;
  error?: boolean;
  loading?: boolean;
  total: number;
}) {
  const bar: React.ReactNode =
    total > 0 ? (
      <div
        aria-hidden
        className="segmented-3d flex h-3.5 gap-0.5 rounded-full! p-[3px]"
      >
        {asmCount > 0 ? (
          <span
            className="segment-3d-orange rounded-full"
            style={{ flex: asmCount }}
          />
        ) : null}
        {blueskyCount > 0 ? (
          <span
            className="segment-3d-bluesky rounded-full"
            style={{ flex: blueskyCount }}
          />
        ) : null}
        {mastodonCount > 0 ? (
          <span
            className="mastodon-3d-surface rounded-full"
            style={{ flex: mastodonCount }}
          />
        ) : null}
      </div>
    ) : (
      <div className="well-3d rounded-xl px-3 py-3 text-center">
        <p className="text-muted-foreground text-xs">
          {error
            ? "Unavailable right now."
            : "No people match the current filters."}
        </p>
      </div>
    );

  return (
    <section
      aria-labelledby="explore-people-in-view"
      className="surface-3d space-y-4 rounded-2xl! p-4"
    >
      <div className="flex items-center gap-2.5">
        <span className="orange-3d-surface grid size-9 shrink-0 place-items-center rounded-xl bg-linear-to-b from-[#ff9500] to-[#e65500] text-white">
          <ChartNoAxesColumn aria-hidden className="size-4" />
        </span>
        <h2
          className="flex-1 text-sm font-semibold"
          id="explore-people-in-view"
        >
          In this view
        </h2>
        <span
          className="chip-3d-raised shrink-0 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums"
          title={String(total)}
        >
          <span className="sr-only">Total </span>
          {formatNumber(total)}
        </span>
      </div>
      {loading && !error ? <Skeleton className="h-10 rounded-xl" /> : bar}
      <dl className="divide-border/60 divide-y">
        <div className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
          <dt className="flex items-center gap-2.5 text-sm">
            <PeopleSourceMark size="md" source="asm" />
            asocialmedia
          </dt>
          <dd
            className="text-sm font-semibold tabular-nums"
            title={String(asmCount)}
          >
            {formatNumber(asmCount)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
          <dt className="flex items-center gap-2.5 text-sm">
            <PeopleSourceMark size="md" source="bluesky" />
            Bluesky
          </dt>
          <dd
            className="text-sm font-semibold tabular-nums"
            title={String(blueskyCount)}
          >
            {formatNumber(blueskyCount)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
          <dt className="flex items-center gap-2.5 text-sm">
            <PeopleSourceMark size="md" source="mastodon" />
            Mastodon
          </dt>
          <dd
            className="text-sm font-semibold tabular-nums"
            title={String(mastodonCount)}
          >
            {formatNumber(mastodonCount)}
          </dd>
        </div>
      </dl>
    </section>
  );
}
