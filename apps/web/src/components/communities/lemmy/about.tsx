"use client";

import {
  lemmyMarkdown,
  lemmyPath,
  splitLemmySidebar,
} from "@asm/protocols/contracts";
import type { LemmyCommunity } from "@asm/protocols/contracts";
import { Card } from "@asm/ui/shadui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@asm/ui/shadui/sheet";
import { BookOpen, ChevronDown, PanelRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import CommunityAvatar from "@/components/communities/card/community-avatar";
import SearchField from "@/components/layouts/navigation/search-field";
import RowBannerWash from "@/components/layouts/shell/row-banner-wash";
import SidebarFooterLinks from "@/components/layouts/shell/sidebar-footer-links";
import { formatNumber } from "@/lib/utils";

import { lemmyImage } from "./community";
import { SourceLink } from "./content";
import { LemmyMarkdown } from "./markdown";

function AboutText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 320 || text.split("\n").length > 8;
  return (
    <div>
      {long && !expanded ? (
        <p className="text-muted-foreground line-clamp-6 text-sm leading-relaxed wrap-anywhere">
          {lemmyMarkdown(text)
            .map((span) => span.text)
            .join("")}
        </p>
      ) : (
        <LemmyMarkdown
          text={text}
          className="text-muted-foreground text-sm sm:text-sm"
        />
      )}
      {long && (
        <button
          type="button"
          aria-expanded={expanded}
          className="text-primary mt-1 text-xs font-semibold"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

function Rule({ text }: { text: string }) {
  const [title = "", ...rest] = text.split("\n");
  const details = rest.join("\n").trim();
  const spans = lemmyMarkdown(title);
  if (!details || spans.some((span) => span.href)) {
    return <LemmyMarkdown text={text} className="sm:text-sm" />;
  }
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-2 text-sm font-medium wrap-anywhere [&::-webkit-details-marker]:hidden">
        {spans.map((span) => span.text).join("")}
        <ChevronDown
          aria-hidden
          className="text-muted-foreground mt-0.5 size-4 shrink-0 group-open:rotate-180"
        />
      </summary>
      <LemmyMarkdown
        text={details}
        className="text-muted-foreground mt-2 sm:text-sm"
      />
    </details>
  );
}

function SidebarCards({ community }: { community: LemmyCommunity }) {
  const { about, rules } = splitLemmySidebar(community.description);
  const stats = [
    ["Subscribers", community.subscribers],
    ["Posts", community.posts],
    ["Active this month", community.activeMonthly],
  ] as const;
  return (
    <>
      <Card className="relative shrink-0 rounded-2xl!">
        <RowBannerWash
          bannerUrl={lemmyImage(community.banner)}
          className="h-28 rounded-t-2xl"
        />
        <div className="relative space-y-3 p-4">
          <h2 className="text-base font-bold">About</h2>
          <Link
            className="flex items-center gap-3 no-underline"
            href={lemmyPath("community", community.ref)}
            prefetch={false}
          >
            <CommunityAvatar
              accentColor="ember"
              avatarUrl={lemmyImage(community.icon)}
              className="size-11 shrink-0"
              name={community.title}
              slug={community.id}
            />
            <div className="min-w-0 flex-1">
              <p className="text-foreground truncate text-sm font-semibold">
                {community.title}
              </p>
              <p className="text-muted-foreground truncate text-xs">
                {community.handle}
              </p>
            </div>
          </Link>
          {about && <AboutText key={community.id} text={about} />}
          <dl className="border-border/60 grid grid-cols-3 gap-1 border-t pt-3">
            {stats.map(([label, value]) => (
              <div
                key={label}
                className="flex min-w-0 flex-col-reverse justify-end gap-1"
              >
                <dt className="text-muted-foreground text-[11px] leading-tight">
                  {label}
                </dt>
                <dd className="text-foreground text-base leading-none font-semibold tabular-nums">
                  {formatNumber(value)}
                </dd>
              </div>
            ))}
          </dl>
          <SourceLink href={community.id} />
        </div>
      </Card>
      {rules.length > 0 && (
        <Card className="shrink-0 rounded-2xl! px-4 pt-4 pb-1">
          <h2 className="mb-1 flex items-center gap-2 text-base font-bold">
            <BookOpen aria-hidden className="text-primary size-4" />
            Rules
          </h2>
          <ol className="divide-border/60 divide-y">
            {rules.map((rule, index) => (
              <li
                key={`${community.id}-${index}`}
                className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-1.5 py-3"
              >
                <span
                  aria-hidden
                  className="text-muted-foreground text-sm font-semibold tabular-nums"
                >
                  {index + 1}.
                </span>
                <Rule text={rule} />
              </li>
            ))}
          </ol>
        </Card>
      )}
    </>
  );
}

export function LemmySidebarButton({
  community,
}: {
  community: LemmyCommunity;
}) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <button
          aria-label="About and rules"
          className="icon-btn-3d flex size-9 shrink-0 items-center justify-center lg:hidden"
          type="button"
        >
          <PanelRight className="size-4" aria-hidden />
        </button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="flex w-[min(92vw,22rem)] flex-col overflow-y-auto overscroll-contain"
      >
        <SheetTitle>Community details</SheetTitle>
        <SheetDescription className="sr-only">
          {community.handle}
        </SheetDescription>
        <SidebarCards community={community} />
      </SheetContent>
    </Sheet>
  );
}

export function LemmySidebar({ community }: { community: LemmyCommunity }) {
  return (
    <aside className="bg-background border-border/60 sticky top-0 z-30 hidden h-screen w-72 shrink-0 flex-col border-l px-2.5 pt-2.5 pb-6 lg:flex xl:w-80">
      <div className="shrink-0 pb-4">
        <SearchField />
      </div>
      <div className="hide-native-scrollbar flex flex-1 flex-col gap-4 overflow-y-auto pb-16">
        <SidebarCards community={community} />
        <SidebarFooterLinks />
      </div>
    </aside>
  );
}
