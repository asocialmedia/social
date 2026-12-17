import { Check, ShieldCheck, UserRound, BadgeCheck } from "lucide-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { StatusActionButton } from "@/components/feedback/status-action-button";
import { DialogPanel } from "@/components/surface/dialog-panel";
import { surface3d } from "@/features/messages/lib/message-recipes";
import { useAppTheme } from "@/theme";

import type { CommunityMember } from "../lib/communities-api";
import {
  COMMUNITY_BADGE_META,
  isCommunityBadgedRole,
} from "../lib/community-role-badge";
import { rosterActions, selectedRosterAction } from "../lib/roster-policy";
import type { AssignableRole } from "../lib/roster-policy";

const roles = {
  MODERATOR: {
    icon: ShieldCheck,
    label: "Moderator",
    detail: "Can manage posts and members.",
  },
  MEMBER: {
    icon: BadgeCheck,
    label: "Member",
    detail: "Gets a member badge in this community.",
  },
  PARTICIPANT: {
    icon: UserRound,
    label: "Participant",
    detail: "Removes the member badge without removing access.",
  },
};

export function CommunityRoleDialog({
  member,
  actor,
  viewerId,
  onClose,
  onSave,
}: {
  member: CommunityMember;
  actor?: string;
  viewerId: string;
  onClose: () => void;
  onSave: (role: AssignableRole) => void;
}) {
  const { theme, isDark } = useAppTheme();
  const [selected, setSelected] = useState<AssignableRole | null>(null);
  const surface = surface3d(isDark);
  const accent = isDark ? "#ff9c47" : "#e85d04";
  const selectedBackground = isDark ? "#36271e" : "#fff4e8";
  const background = isDark ? "#242424" : "#ffffff";
  const self = member.id === viewerId;
  const choice = selectedRosterAction(actor, member.role, self, selected);
  const current = isCommunityBadgedRole(member.role)
    ? COMMUNITY_BADGE_META[member.role].label
    : "Participant";
  return (
    <DialogPanel
      title="Community role"
      description={`@${member.username}  ·  ${current}`}
      onClose={onClose}
      leading={
        <UserAvatar
          size={44}
          url={member.avatarUrl}
          username={member.username}
        />
      }
    >
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="New role"
        className="gap-2"
      >
        {rosterActions(actor, member.role, self).map(({ role }) => {
          const { icon: Icon, label, detail } = roles[role];
          const checked = role === choice?.role;
          const tint = role === "MODERATOR" ? accent : theme.inputText;
          return (
            <Pressable
              key={role}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityHint={detail}
              accessibilityState={{ checked }}
              onPress={() => setSelected(role)}
              className="flex-row items-center gap-3 rounded-2xl p-3"
              style={({ pressed }) => ({
                opacity: pressed ? 0.75 : 1,
                backgroundColor: checked ? selectedBackground : background,
                borderColor: checked ? accent : surface.border,
                borderWidth: 1,
                boxShadow: surface.shadows,
              })}
            >
              <View
                className="size-9 items-center justify-center rounded-xl"
                style={{
                  backgroundColor:
                    role === "MODERATOR" ? `${accent}18` : theme.cardBorder,
                }}
              >
                <Icon size={20} color={tint} />
              </View>
              <View className="min-w-0 flex-1 gap-1">
                <Text
                  style={{
                    fontFamily: "SofiaProBold",
                    fontSize: 15,
                    color: theme.inputText,
                  }}
                >
                  {label}
                </Text>
                <Text
                  style={{
                    fontFamily: "SofiaProReg",
                    fontSize: 13,
                    lineHeight: 17,
                    color: theme.dividerText,
                  }}
                >
                  {role === "MEMBER" && member.role === "MODERATOR"
                    ? "Removes moderation permissions."
                    : detail}
                </Text>
              </View>
              <View
                className="size-5 items-center justify-center rounded-full"
                style={{
                  borderWidth: 1.5,
                  borderColor: checked ? accent : theme.dividerText,
                  backgroundColor: checked ? accent : "transparent",
                }}
              >
                {checked ? (
                  <Check size={13} strokeWidth={3} color="#ffffff" />
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      <View className="mt-5 flex-row items-center gap-3">
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          className="min-h-12 flex-1 items-center justify-center rounded-full"
          style={({ pressed }) => ({
            backgroundColor: surface.background,
            boxShadow: surface.shadows,
            opacity: pressed ? 0.65 : 1,
          })}
        >
          <Text
            style={{
              fontFamily: "SofiaProMed",
              fontSize: 15,
              color: theme.inputText,
            }}
          >
            Cancel
          </Text>
        </Pressable>
        <View className="flex-1">
          <StatusActionButton
            label="Save role"
            disabled={!choice}
            onPress={() => {
              if (choice) {
                onSave(choice.role);
              }
            }}
          />
        </View>
      </View>
    </DialogPanel>
  );
}
