import { ChevronRight, LockKeyhole, Pin, Users, X } from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { DetailsBanner } from "@/features/messages/components/chat-details-drawer";
import { ChatTabs } from "@/features/messages/components/chat-settings";
import { surface3d } from "@/features/messages/lib/message-recipes";
import { useAppTheme } from "@/theme";

import type { CommunityData } from "../lib/communities-api";
import { CommunityAvatar } from "./community-avatar";
import { CommunityJoinRequests } from "./community-join-requests";

function DetailRow({
  icon: Icon,
  label,
  detail,
  onPress,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  detail?: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { theme } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      className="min-h-12 flex-row items-center gap-3 px-3 py-3 active:opacity-70"
      style={{ opacity: disabled ? 0.55 : 1 }}
    >
      <Icon color={theme.dividerText} size={17} />
      <View className="min-w-0 flex-1">
        <Text
          className="font-sofiaProSoftMed text-sm"
          style={{ color: theme.inputText }}
        >
          {label}
        </Text>
        {detail ? (
          <Text
            numberOfLines={1}
            className="font-sofiaProSoft text-xs"
            style={{ color: theme.dividerText }}
          >
            {detail}
          </Text>
        ) : null}
      </View>
      <ChevronRight size={15} color={theme.dividerText} />
    </Pressable>
  );
}

export function CommunityChatDetails({
  community,
  channelName,
  thread,
  topic,
  announcement,
  canReviewRequests,
  management,
  onClose,
  onCommunity,
  onPins,
  loadingPins,
  onPrivateThread,
  children,
}: {
  community: CommunityData;
  channelName: string;
  thread: boolean;
  topic?: string | null;
  announcement: boolean;
  canReviewRequests: boolean;
  management: ReactNode;
  onClose: () => void;
  onCommunity: () => void;
  onPins: () => void;
  loadingPins: boolean;
  onPrivateThread?: () => void;
  children: ReactNode;
}) {
  const { theme, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const card = surface3d(isDark);
  const [tab, setTab] = useState<"details" | "manage">("details");
  const manage = Boolean(management) && tab === "manage";
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      <DetailsBanner
        avatar={community.avatarUrl}
        banner={community.bannerUrl}
      />
      <View className="absolute top-3 right-3 z-10">
        <IconButton3D
          icon={X}
          size={36}
          iconSize={17}
          accessibilityLabel="Close details"
          onPress={onClose}
        />
      </View>
      <View className="-mt-12 flex-row items-end gap-3 px-3 pb-3">
        <CommunityAvatar community={community} size={80} />
        <View className="min-w-0 flex-1 pb-1">
          <Text
            accessibilityRole="header"
            className="font-sofiaProSoftBold text-lg leading-6"
            numberOfLines={2}
            style={{ color: theme.inputText }}
          >
            {thread ? "" : "# "}
            {channelName}
          </Text>
          <Text
            className="font-sofiaProSoft text-xs"
            numberOfLines={1}
            style={{ color: theme.dividerText }}
          >
            a/{community.slug}
          </Text>
        </View>
      </View>
      <View className="gap-4 px-3">
        {management ? (
          <ChatTabs
            options={[
              { key: "details", label: "Details" },
              { key: "manage", label: "Manage" },
            ]}
            value={manage ? "manage" : "details"}
            onChange={setTab}
          />
        ) : null}
        {management ? (
          <View style={{ display: manage ? "flex" : "none" }}>
            {management}
          </View>
        ) : null}
        {manage ? null : (
          <View className="gap-3">
            {topic ? (
              <Text
                className="font-sofiaProSoft px-2 text-sm"
                style={{ color: theme.dividerText }}
              >
                {topic}
              </Text>
            ) : null}
            <View
              className="overflow-hidden rounded-2xl border"
              style={{
                backgroundColor: theme.cardBg,
                borderColor: card.border,
                boxShadow: card.shadows,
              }}
            >
              <DetailRow
                icon={Users}
                label="View community"
                detail={community.name}
                onPress={onCommunity}
              />
              {canReviewRequests ? (
                <View className="px-3 pb-2">
                  <CommunityJoinRequests slug={community.slug} />
                </View>
              ) : null}
              <View
                className="mx-3 h-px"
                style={{ backgroundColor: theme.cardBorder }}
              />
              <DetailRow
                icon={Pin}
                label="Pinned messages"
                onPress={onPins}
                disabled={loadingPins}
              />
              {onPrivateThread ? (
                <>
                  <View
                    className="mx-3 h-px"
                    style={{ backgroundColor: theme.cardBorder }}
                  />
                  <DetailRow
                    icon={LockKeyhole}
                    label="Start a private thread"
                    onPress={onPrivateThread}
                  />
                </>
              ) : null}
            </View>
            {children}
            {announcement ? (
              <Text
                className="font-sofiaProSoft px-3 text-sm"
                style={{ color: theme.dividerText }}
              >
                Only community staff can post announcements here.
              </Text>
            ) : null}
          </View>
        )}
      </View>
    </ScrollView>
  );
}
