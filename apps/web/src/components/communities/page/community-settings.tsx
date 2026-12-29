"use client";

import type { CommunityData } from "@asm/db";
import {
  COMMUNITY_ACCESS_OPTIONS,
  splitCommunityRules,
} from "@asm/db/communities";
import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import { Input } from "@asm/ui/shadui/input";
import { Switch } from "@asm/ui/shadui/switch";
import { Tabs, TabsList, TabsContent } from "@asm/ui/shadui/tabs";
import { Textarea } from "@asm/ui/shadui/textarea";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  UserRound,
  Check,
  Globe2,
  KeyRound,
  LockKeyhole,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { AnimatedTabTrigger } from "@/components/home/feedview/animated-tab-trigger";
import { FeedPageHeader } from "@/components/layouts/feed-page-header";
import { HeaderBannerWash } from "@/components/layouts/header-banner-wash";
import { ProfileEditCard } from "@/components/settings/profile-edit-card";
import { SettingsSectionHeader } from "@/components/settings/settings-section-card";
import { communityAccentStyle } from "@/lib/communities/accent";
import { croppedImageFile } from "@/lib/media/cropped-image-file";
import type { UploadStage } from "@/lib/media/media-upload-client";
import { uploadMediaFile } from "@/lib/media/media-upload-client";
import { getDefaultAvatar } from "@/lib/utils/image-url";

import CommunityAvatar from "../card/community-avatar";
import CommunityAccentPicker from "../create/community-accent-picker";
import CommunityTopicPicker from "../create/community-topic-picker";
import CommunityJoinRequests from "./community-join-requests";
import { CommunityPeople } from "./community-people";
import { CommunityRules } from "./community-rules";

const icons = {
  PUBLIC: Globe2,
  RESTRICTED: Users,
  PRIVATE: LockKeyhole,
  INVITE: KeyRound,
};

async function send<T>(
  url: string,
  method = "GET",
  body?: unknown
): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error ?? "Couldn’t save changes. Try again.");
  }
  return result;
}

export default function CommunitySettings({
  community,
  owner,
}: {
  community: CommunityData;
  owner: boolean;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const [tab, setTab] = useState("Profile");
  const [name, setName] = useState(community.name);
  const [description, setDescription] = useState(community.description);
  const [accentColor, setAccentColor] = useState(community.accentColor);
  const [topics, setTopics] = useState([...(community.topics ?? [])]);
  const [rulesText, setRulesText] = useState(community.rules?.join("\n") ?? "");
  const rules = splitCommunityRules(rulesText);
  const [access, setAccess] = useState<string>(
    community.inviteOnly ? "INVITE" : community.type
  );
  const [mature, setMature] = useState(community.mature);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [username, setUsername] = useState("");
  const [avatar, setAvatar] = useState(community.avatarUrl);
  const [banner, setBanner] = useState(community.bannerUrl);
  const [slotBusy, setSlotBusy] = useState("");
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState<UploadStage | null>(null);
  const base = `/api/communities/${community.slug}`;
  const endpoint = `${base}/settings`;
  const invitations = useQuery({
    enabled: Boolean(community.inviteOnly && tab === "Moderation"),
    queryKey: ["community-invites", community.id],
    queryFn: () => send<{ invitations: string[] }>(endpoint),
  });
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (error_) {
      setError(
        error_ instanceof Error ? error_.message : "Couldn’t save changes."
      );
    }
    setBusy(false);
  }
  function refresh() {
    for (const key of [
      "community",
      "community-preview",
      "community-members",
      "communities",
      "community-feed",
      "post-feed",
      "community-joined",
    ]) {
      void client.invalidateQueries({ queryKey: [key] });
    }
    router.refresh();
  }
  function save() {
    return run(async () => {
      if (rules.length > 10 || rules.some((rule) => rule.length > 250)) {
        throw new Error("Use up to 10 rules, each within 250 characters.");
      }
      await send(endpoint, "PATCH", {
        name,
        description,
        topics,
        accentColor,
        rules,
        ...(owner ? { access, mature } : {}),
      });
      setNotice("Settings saved");
      refresh();
    });
  }
  async function photo(file: Blob | null, slot: "banner" | "avatar") {
    if (busy) {
      return;
    }
    await run(async () => {
      setSlotBusy(slot);
      setProgress(0);
      const url = `${base}/${slot}`;
      const setImage = slot === "avatar" ? setAvatar : setBanner;
      if (file) {
        const upload = await uploadMediaFile(
          file instanceof File ? file : croppedImageFile(file, slot),
          { purpose: slot, onProgress: setProgress, onStage: setStage }
        );
        if (upload.status === "REJECTED") {
          throw new Error("This image was rejected. Choose another file.");
        }
        const linked = await send<Record<string, { url: string }>>(
          url,
          "POST",
          { mediaId: upload.mediaId }
        );
        setImage(linked[slot].url);
      } else {
        await send(url, "DELETE");
        setImage(null);
      }
      setNotice("Image updated");
      refresh();
    });
    setSlotBusy("");
    setStage(null);
  }
  function invite(target: string, revoke = false) {
    void run(async () => {
      await send(endpoint, "POST", { username: target, revoke });
      setUsername("");
      await invitations.refetch();
      setNotice(
        revoke
          ? "Invitation revoked"
          : "Invited. Share the community address with them."
      );
    });
  }
  return (
    <main className="border-border/60 mx-auto flex min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] sm:border-x lg:max-w-5xl">
      <Tabs
        className="flex min-h-0 flex-1 flex-col"
        value={tab}
        onValueChange={(next) => {
          setTab(next);
          setNotice("");
          setError("");
        }}
      >
        <div className="z-20 shrink-0 bg-[hsl(var(--background-alt))]/90 backdrop-blur-md">
          <div
            className="relative isolate overflow-hidden pt-4 pb-2 sm:pt-5 sm:pb-3 [&_h1]:text-base sm:[&_h1]:text-xl"
            style={communityAccentStyle(accentColor)}
          >
            {banner ? (
              <HeaderBannerWash
                key={banner}
                className="-z-10"
                bannerUrl={banner}
              />
            ) : (
              <div
                aria-hidden
                className="absolute inset-0 -z-10 bg-linear-to-br from-[var(--community-accent)] via-transparent to-transparent opacity-25"
              />
            )}
            <FeedPageHeader
              title={`Configure a/${community.slug}`}
              icon={
                <CommunityAvatar
                  className="size-7 shrink-0 rounded-lg! ring-1 ring-white/40"
                  avatarUrl={avatar}
                  accentColor={accentColor}
                  name={name}
                  slug={community.slug}
                />
              }
              fallbackHref={`/a/${community.slug}`}
            />
          </div>
          <div className="border-border/60 relative flex items-center border-b py-1.5">
            <TabsList
              aria-label="Community settings"
              className="hide-native-scrollbar flex h-full min-w-0 flex-1 justify-start gap-0 overflow-x-auto rounded-none! bg-transparent p-0"
            >
              {["Profile", "Rules", "Access", "Moderation"].map((section) => (
                <AnimatedTabTrigger
                  active={tab === section}
                  value={section}
                  key={section}
                  layoutId="community-settings-tab"
                  className="shrink-0 max-sm:flex-1 max-sm:px-1.5 max-sm:data-[state=active]:px-1.5"
                >
                  {section}
                </AnimatedTabTrigger>
              ))}
            </TabsList>
          </div>
        </div>
        <TabsContent
          key={tab}
          value={tab}
          className="hide-native-scrollbar mt-0 min-h-0 flex-1 overflow-y-auto"
        >
          <div className="grid items-start gap-4 p-4 sm:p-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
            <div className="min-w-0 space-y-4">
              {tab === "Profile" && (
                <>
                  <SettingsSectionHeader
                    title="Profile"
                    icon={UserRound}
                    description={`How a/${community.slug} appears across asocialmedia`}
                  />
                  <ProfileEditCard
                    banner={{
                      src: banner ?? "",
                      user: community,
                      canRemove: Boolean(banner),
                      isRemoved: !banner,
                      isUploading: slotBusy === "banner",
                      stage,
                      progress,
                      onBannerCropped: (file) => {
                        if (file) {
                          photo(file, "banner");
                        }
                      },
                      onGifSelected: (file) => {
                        if (file) {
                          photo(file, "banner");
                        }
                      },
                      onRemove: () => photo(null, "banner"),
                    }}
                    avatar={{
                      src: avatar ?? getDefaultAvatar(community.slug),
                      user: community,
                      canDelete: Boolean(avatar),
                      isDeleted: !avatar,
                      isUploading: slotBusy === "avatar",
                      stage,
                      progress,
                      onImageCropped: (file) => {
                        if (file) {
                          photo(file, "avatar");
                        }
                      },
                      onGifSelected: (file) => {
                        if (file) {
                          photo(file, "avatar");
                        }
                      },
                      onDelete: () => photo(null, "avatar"),
                    }}
                  >
                    <label className="block text-sm font-semibold">
                      Community name
                      <Input
                        className="mt-2"
                        value={name}
                        maxLength={21}
                        onChange={(event) => setName(event.target.value)}
                      />
                    </label>
                    <p className="text-muted-foreground mt-2 text-xs leading-snug">
                      Photos update immediately. Your address stays a/
                      {community.slug}.
                    </p>
                  </ProfileEditCard>
                  <Card className="rounded-2xl! p-5">
                    <label className="block text-sm font-semibold">
                      Description
                      <Textarea
                        className="mt-2"
                        rows={3}
                        maxLength={500}
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                      />
                    </label>
                  </Card>
                  <Card className="space-y-3 rounded-2xl! p-5">
                    <h2 className="font-semibold">Accent color</h2>
                    <CommunityAccentPicker
                      value={accentColor}
                      onChange={setAccentColor}
                    />
                  </Card>
                  <Card className="space-y-3 rounded-2xl! p-5">
                    <h2 className="font-semibold">Topics</h2>
                    <CommunityTopicPicker
                      selected={topics}
                      onChange={setTopics}
                    />
                  </Card>
                </>
              )}
              {tab === "Rules" && (
                <Card className="space-y-3 rounded-2xl! p-5">
                  <label htmlFor="rules" className="font-semibold">
                    Community rules
                  </label>
                  <p className="text-muted-foreground text-sm">
                    Write one rule per line. Each can be up to 250 characters.
                  </p>
                  <Textarea
                    rows={9}
                    id="rules"
                    className="leading-7"
                    value={rulesText}
                    onChange={(event) => setRulesText(event.target.value)}
                    placeholder="Respect other members."
                  />
                  <p className="text-muted-foreground text-xs">
                    {rules.length}/10 rules
                  </p>
                </Card>
              )}
              {tab === "Access" && (
                <Card className="space-y-3 rounded-2xl! p-5">
                  <h2 className="font-semibold">Who can join?</h2>
                  {!owner && (
                    <p className="text-muted-foreground text-sm">
                      Only the owner can change access.
                    </p>
                  )}
                  {COMMUNITY_ACCESS_OPTIONS.map((option) => {
                    const Icon = icons[option.value];
                    return (
                      <button
                        type="button"
                        disabled={!owner || busy}
                        aria-pressed={access === option.value}
                        className="border-border/60 flex min-h-16 w-full items-center gap-3 rounded-xl border p-3 text-left aria-pressed:border-orange-500 aria-pressed:bg-orange-500/5"
                        onClick={() => setAccess(option.value)}
                        key={option.value}
                      >
                        <Icon className="size-5 shrink-0" />
                        <span className="flex-1 text-sm font-semibold">
                          {option.label}
                          <span className="text-muted-foreground block text-xs leading-5 font-normal">
                            {option.detail}
                          </span>
                        </span>
                        {access === option.value && (
                          <Check className="size-5 text-orange-500" />
                        )}
                      </button>
                    );
                  })}
                  <label
                    htmlFor="mature-community"
                    className="flex items-center justify-between gap-4 pt-3 text-sm font-semibold"
                  >
                    Mature community (18+)
                    <Switch
                      id="mature-community"
                      checked={mature}
                      disabled={!owner || busy}
                      onCheckedChange={setMature}
                    />
                  </label>
                  <p className="text-muted-foreground text-xs leading-5">
                    Existing members keep their roles. Manage invitations and
                    outstanding requests in Moderation.
                  </p>
                </Card>
              )}
              {tab === "Moderation" && (
                <>
                  {community.inviteOnly && (
                    <Card className="space-y-3 rounded-2xl! p-5">
                      <h2 className="font-semibold">Invite a member</h2>
                      <p className="text-muted-foreground text-sm">
                        Share a/{community.slug} with the invited account. They
                        have seven days to join.
                      </p>
                      <div className="flex gap-2">
                        <Input
                          aria-label="Username"
                          value={username}
                          onChange={(event) => setUsername(event.target.value)}
                          placeholder="@username"
                        />
                        <Button
                          variant="premium"
                          onClick={() => invite(username)}
                          disabled={busy || !username.trim()}
                        >
                          Invite
                        </Button>
                      </div>
                      {invitations.isError && (
                        <p role="alert">Couldn’t load invitations.</p>
                      )}
                      {invitations.data?.invitations.map((target) => (
                        <div
                          className="flex items-center justify-between"
                          key={target}
                        >
                          @{target}
                          <Button
                            disabled={busy}
                            variant="ghost"
                            onClick={() => invite(target, true)}
                          >
                            Revoke
                          </Button>
                        </div>
                      ))}
                    </Card>
                  )}
                  <Card className="space-y-3 rounded-2xl! p-5">
                    {community.type !== "PUBLIC" && (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="text-sm font-semibold">
                          Membership requests
                        </h2>
                        <CommunityJoinRequests slug={community.slug} />
                      </div>
                    )}
                    <CommunityPeople
                      communityId={community.id}
                      slug={community.slug}
                      canModerate
                    />
                  </Card>
                </>
              )}
            </div>
            <div className="space-y-4 xl:sticky xl:top-6">
              <Card className="space-y-2 rounded-2xl! p-4">
                <div className="flex items-center gap-3">
                  <CommunityAvatar
                    avatarUrl={avatar}
                    accentColor={accentColor}
                    name={name}
                    slug={community.slug}
                    className="size-11"
                  />
                  <div className="min-w-0">
                    <h2 className="truncate font-semibold">{name}</h2>
                    <p className="text-muted-foreground text-xs">
                      a/{community.slug}
                    </p>
                  </div>
                </div>
                <p className="text-muted-foreground text-sm leading-6 wrap-anywhere">
                  {description}
                </p>
              </Card>
              <CommunityRules rules={rules} />
            </div>
          </div>
        </TabsContent>
        {(tab !== "Moderation" || notice || error) && (
          <div className="border-border/60 flex shrink-0 items-center justify-end gap-3 border-t px-4 py-3 sm:px-6">
            {(error || notice) && (
              <output className="mr-auto text-sm">{error || notice}</output>
            )}
            {tab !== "Moderation" && (
              <Button
                variant="premium"
                disabled={busy || (!owner && tab === "Access")}
                onClick={save}
              >
                {busy ? "Updating…" : "Save changes"}
              </Button>
            )}
          </div>
        )}
      </Tabs>
    </main>
  );
}
