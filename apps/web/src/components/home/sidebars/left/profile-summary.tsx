"use client";

import type { UserData } from "@asm/db";
import {
  CalendarDays,
  FileText,
  Flame,
  Globe,
  Link2,
  UserPlus,
  Users,
} from "lucide-react";
import Image from "next/image";
import type React from "react";
import {
  FaBluesky,
  FaGithub,
  FaLinkedin,
  FaReddit,
  FaXTwitter,
} from "react-icons/fa6";

import UserAvatar from "@/components/layouts/user/user-avatar";
import UserBadge from "@/components/layouts/user/user-badge";
import PostLinkedContent from "@/components/posts/content/post-linked-content";
import { getAuraFlameClass } from "@/lib/aura/aura";
import { calendarLabel } from "@/lib/calendar-label";
import { getUserCount, getUserPostCount } from "@/lib/types";
import { cn, formatNumber } from "@/lib/utils";
import { getSecureImageUrl } from "@/lib/utils/image-url";

const ProfileStat = ({
  icon: Icon,
  iconClassName,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  iconClassName?: string;
  label: string;
  value: number;
}) => (
  <div className="flex min-w-0 flex-col items-center gap-0.5">
    <Icon className={cn("h-4 w-4", iconClassName ?? "text-muted-foreground")} />
    <span className="text-sm font-semibold tabular-nums">
      {formatNumber(value)}
    </span>
    <span className="text-muted-foreground/80 truncate text-[10px] tracking-wide uppercase">
      {label}
    </span>
  </div>
);

interface ProfileSocialLink {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
}

function getSocialLinks(user: UserData): ProfileSocialLink[] {
  const links: ProfileSocialLink[] = [];
  if (user.customDomain) {
    const domain = user.customDomain.replace(/^https?:\/\//, "");
    links.push({
      href: `https://${domain}`,
      icon: Globe,
      label: `Website: ${domain}`,
    });
  }
  if (user.blueskyHandle) {
    const handle = user.blueskyHandle.replace(/^@/, "");
    links.push({
      href: `https://bsky.app/profile/${handle}`,
      icon: FaBluesky,
      label: `Bluesky: @${handle}`,
    });
  }
  if (user.githubUsername) {
    links.push({
      href: `https://github.com/${user.githubUsername}`,
      icon: FaGithub,
      label: `GitHub: ${user.githubUsername}`,
    });
  }
  if (user.linkedinUsername) {
    links.push({
      href: `https://www.linkedin.com/in/${user.linkedinUsername}`,
      icon: FaLinkedin,
      label: `LinkedIn: ${user.linkedinUsername}`,
    });
  }
  if (user.twitterUsername) {
    links.push({
      href: `https://x.com/${user.twitterUsername}`,
      icon: FaXTwitter,
      label: `Twitter / X: ${user.twitterUsername}`,
    });
  }
  if (user.redditUsername) {
    links.push({
      href: `https://www.reddit.com/user/${user.redditUsername}`,
      icon: FaReddit,
      label: `Reddit: ${user.redditUsername}`,
    });
  }
  // Custom links are validated as absolute http(s) URLs on write; the
  // protocol check here keeps a stray stored value from becoming an href.
  for (const link of user.customUrls ?? []) {
    if (!URL.canParse(link)) {
      continue;
    }
    const url = new URL(link);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      continue;
    }
    links.push({
      href: url.href,
      icon: Link2,
      label: `Link: ${url.host}${url.pathname === "/" ? "" : url.pathname}`,
    });
  }
  return links;
}

export function ProfileSummary({ userData }: { userData: UserData }) {
  const socialLinks = getSocialLinks(userData);
  const hasBanner = Boolean(userData.bannerUrl);

  let bannerContent: React.ReactNode;
  if (hasBanner && userData.bannerUrl) {
    bannerContent = (
      <Image
        alt=""
        className="object-cover"
        fill
        sizes="336px"
        src={getSecureImageUrl(userData.bannerUrl)}
        unoptimized
      />
    );
  } else if (userData.avatarUrl) {
    bannerContent = (
      <div
        aria-hidden
        className="absolute inset-0 scale-110 bg-cover bg-center opacity-30 blur-md"
        style={{
          backgroundImage: `url(${getSecureImageUrl(userData.avatarUrl)})`,
        }}
      />
    );
  } else {
    bannerContent = (
      <div className="absolute inset-0 bg-linear-to-br from-[#ff9500] via-[#e65500] to-[#8b2f00] opacity-80" />
    );
  }

  return (
    <>
      {/* Banner */}
      <div className="relative h-24 overflow-hidden">
        {bannerContent}
        {hasBanner ? (
          <div className="absolute inset-0 bg-linear-to-b from-[hsl(var(--primary)/0.45)] via-[hsl(var(--primary)/0.15)] to-[hsl(var(--background-alt))]" />
        ) : (
          <div className="absolute inset-0 bg-linear-to-t from-[hsl(var(--background-alt))] to-transparent" />
        )}
        <div className="bg-border/40 absolute inset-x-0 bottom-0 h-px" />
      </div>

      {/* Avatar + identity */}
      <div className="px-4">
        <div className="relative z-10 -mt-10 flex items-end justify-between">
          <UserAvatar
            avatarUrl={userData.avatarUrl}
            className="rounded-2xl ring-4 ring-[hsl(var(--background-alt))]"
            size={72}
          />
          <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 pl-2 text-xs">
            <CalendarDays className="size-3.5 shrink-0" />
            <span>
              Joined {calendarLabel(new Date(userData.createdAt), "MMMM yyyy")}
            </span>
          </span>
        </div>

        <div className="mt-2.5">
          <h3 className="flex items-center gap-1.5 text-lg leading-tight font-semibold">
            <span className="truncate">
              {userData.displayName || userData.username}
            </span>
            {/* Interactive here: this sits in the popover's CONTENT, not in
                    its trigger, so the badge's hover card is a sibling surface
                    rather than a nesting conflict. */}
            <UserBadge
              badge={userData.badge}
              badges={userData.badges}
              communityRoles={userData.communityMemberships}
            />
          </h3>
          <p className="text-muted-foreground truncate text-sm">
            @{userData.username}
          </p>
        </div>

        {userData.bio ? (
          <PostLinkedContent
            className="text-muted-foreground mt-2.5 line-clamp-3 text-sm"
            content={userData.bio}
            linkBadge="chip"
          />
        ) : null}

        {socialLinks.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {socialLinks.map((link) => (
              <a
                aria-label={link.label}
                className="pill-3d-hover text-muted-foreground hover:text-foreground flex size-8 items-center justify-center rounded-full transition-colors duration-200"
                href={link.href}
                key={link.label}
                rel="noopener noreferrer"
                target="_blank"
              >
                <link.icon className="h-4 w-4" />
              </a>
            ))}
          </div>
        ) : null}
      </div>

      {/* Stats */}
      <div className="profile-stats-card mx-4 mt-4 grid grid-cols-4 gap-1 px-2 py-2.5">
        <ProfileStat
          icon={FileText}
          label="Posts"
          value={getUserPostCount(userData)}
        />
        <ProfileStat
          icon={Users}
          label="Followers"
          value={getUserCount(userData, "followers")}
        />
        <ProfileStat
          icon={UserPlus}
          label="Following"
          value={getUserCount(userData, "following")}
        />
        <ProfileStat
          icon={Flame}
          iconClassName={getAuraFlameClass(userData.aura)}
          label="Aura"
          value={userData.aura}
        />
      </div>
    </>
  );
}
