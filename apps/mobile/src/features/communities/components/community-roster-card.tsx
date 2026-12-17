import { Ellipsis } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { toast } from "@/components/feedback/toast";
import { authClient } from "@/features/auth/lib/auth-client";
import { useInstall } from "@/features/auth/state/install";
import type { ApiCallOptions } from "@/features/feed/lib/feed-api";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import {
  fetchCommunityRoster,
  setCommunityMemberRole,
} from "../lib/communities-api";
import type {
  CommunityMember,
  CommunityMutationResult,
} from "../lib/communities-api";
import { isCommunityBadgedRole } from "../lib/community-role-badge";
// Requests have their own paginated dialog on the community header.
import {
  rosterActions,
  rosterQuery,
  topMembers,
  topMembersQuery,
} from "../lib/roster-policy";
import CommunityRoleBadge from "./community-role-badge";

// Web's grouping, in the same order. A member holding no role badge is a
// participant and is listed last.
const VISIBLE_LIMIT = 10;
const ROLE_ORDER = ["OWNER", "MODERATOR", "MEMBER", "PARTICIPANT"] as const;

const ROLE_LABELS: Record<string, string> = {
  MEMBER: "Members",
  MODERATOR: "Moderators",
  OWNER: "Owner",
  PARTICIPANT: "Participants",
};

function groupMembers(
  members: CommunityMember[]
): [string, CommunityMember[]][] {
  const buckets = new Map<string, CommunityMember[]>();
  for (const member of members) {
    const known = ROLE_ORDER as readonly string[];
    const role = known.includes(member.role) ? member.role : "PARTICIPANT";
    buckets.set(role, [...(buckets.get(role) ?? []), member]);
  }
  return ROLE_ORDER.filter((role) => buckets.has(role)).map((role) => [
    role,
    buckets.get(role) ?? [],
  ]);
}

export function CommunityRosterCard({
  canModerate,
  onProfile,
  viewerId,
  slug,
}: {
  canModerate: boolean;
  onProfile: (username: string) => void;
  viewerId?: string;
  slug: string;
}) {
  const { theme } = useAppTheme();
  const { runWithInstallToken } = useInstall();
  const [leaders, setLeaders] = useState<CommunityMember[]>([]);
  const [members, setMembers] = useState<CommunityMember[] | null>(null);
  const [actor, setActor] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const options = useCallback(
    async () => ({
      apiBase: getApiBaseUrl(),
      cookie: await authClient.getCookie(),
    }),
    []
  );

  const loadLeaders = useCallback(
    async (resolved: ApiCallOptions) => {
      try {
        const roster = await fetchCommunityRoster(
          slug,
          resolved,
          topMembersQuery
        );
        setLeaders(topMembers(roster?.members ?? []));
      } catch {
        setLeaders([]);
      }
    },
    [slug]
  );

  const load = useCallback(async () => {
    try {
      const resolved = await options();
      void loadLeaders(resolved);
      const roster = await fetchCommunityRoster(
        slug,
        resolved,
        rosterQuery(canModerate)
      );
      if (!roster) {
        setFailed(true);
        return;
      }
      setActor(roster.canModerate ? roster.membership?.role : undefined);
      setMembers(roster.members);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [canModerate, loadLeaders, options, slug]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch the roster on drawer mount
    void load();
  }, [load]);

  const act = async (
    userId: string,
    run: (resolved: ApiCallOptions) => Promise<CommunityMutationResult>,
    successTitle: string
  ) => {
    setBusyUserId(userId);
    let result: CommunityMutationResult | null;
    try {
      const resolved = await options();
      result = await runWithInstallToken(
        () => run(resolved),
        (value) => Boolean(value && value.kind === "install-token-required")
      );
    } catch {
      // A thrown request must not leave the row disabled for good.
      result = { kind: "error", message: "Couldn't do that", status: 0 };
    }
    setBusyUserId(null);
    if (result === null) {
      return;
    }
    if (result.kind !== "success") {
      toast({
        description:
          result.kind === "error" ? result.message : "Couldn't do that",
        title: "That didn't work",
        variant: "destructive",
      });
      return;
    }
    toast({ description: "The roster has been updated.", title: successTitle });
    await load();
  };

  const memberAction = (member: CommunityMember, role: string) => {
    const actions = rosterActions(actor, role, member.id === viewerId);
    if (!canModerate || !viewerId || !actions.length) {
      return null;
    }
    return (
      <Pressable
        accessibilityLabel={`Manage roles for @${member.username}`}
        accessibilityRole="button"
        disabled={busyUserId !== null}
        style={styles.manage}
        onPress={() =>
          Alert.alert(`@${member.username}`, "Change community role", [
            ...actions.map((action) => ({
              text: action.label,
              onPress: () => {
                void act(
                  member.id,
                  (resolved) =>
                    setCommunityMemberRole(
                      slug,
                      member.id,
                      action.role,
                      resolved
                    ),
                  "Role updated"
                );
              },
            })),
            { text: "Cancel", style: "cancel" },
          ])
        }
      >
        {busyUserId === member.id ? (
          <ActivityIndicator />
        ) : (
          <Ellipsis size={20} color={theme.dividerText} />
        )}
      </Pressable>
    );
  };

  const renderMember = (member: CommunityMember, role?: string) => (
    <View key={member.id} style={styles.member}>
      <Pressable
        accessibilityRole="link"
        disabled={!member.username}
        onPress={() => onProfile(member.username)}
        style={[styles.member, styles.memberCopy]}
      >
        <UserAvatar
          size={36}
          url={member.avatarUrl}
          username={member.username}
        />
        <View style={styles.memberCopy}>
          <View style={styles.memberNameRow}>
            <Text
              numberOfLines={1}
              style={[styles.memberName, { color: theme.inputText }]}
            >
              {member.displayName || member.username}
            </Text>
            {isCommunityBadgedRole(member.role) ? (
              <CommunityRoleBadge roleValue={member.role} />
            ) : null}
          </View>
          <Text
            numberOfLines={1}
            style={[styles.note, { color: theme.dividerText }]}
          >
            @{member.username} · {member.aura.toLocaleString()} aura
          </Text>
        </View>
      </Pressable>
      {role ? memberAction(member, role) : null}
    </View>
  );

  // The loading, empty and grouped states resolve together so they cannot drift
  // apart as the roster grows a moderation path.
  const renderMembers = () => {
    if (failed) {
      return (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void load();
          }}
        >
          <Text style={[styles.note, { color: theme.inputText }]}>
            Couldn’t load people. Tap to retry.
          </Text>
        </Pressable>
      );
    }
    if (members === null) {
      return <ActivityIndicator color="#ff9500" />;
    }
    if (members.length === 0) {
      return (
        <Text style={[styles.note, { color: theme.dividerText }]}>
          No members to show yet.
        </Text>
      );
    }
    return groupMembers(
      expanded ? members : members.slice(0, VISIBLE_LIMIT)
    ).map(([role, rows]) => (
      <View key={role} style={styles.group}>
        <Text style={[styles.groupLabel, { color: theme.dividerText }]}>
          {ROLE_LABELS[role] ?? role}
        </Text>
        {rows.map((member) => renderMember(member, role))}
      </View>
    ));
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
      ]}
    >
      <View style={styles.head}>
        <Text style={[styles.title, { color: theme.inputText }]}>People</Text>
      </View>
      {renderMembers()}
      {!failed && members && members.length > VISIBLE_LIMIT ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpanded((value) => !value)}
        >
          <Text style={[styles.tab, { color: "#ff9500" }]}>
            {expanded
              ? "Show less"
              : `Show ${members.length - VISIBLE_LIMIT} more`}
          </Text>
        </Pressable>
      ) : null}
      {!failed && members && leaders.length > 0 ? (
        <View style={styles.group}>
          <View style={styles.head}>
            <Text style={[styles.title, { color: theme.inputText }]}>
              Top members
            </Text>
            <Text style={[styles.note, { color: theme.dividerText }]}>
              by aura
            </Text>
          </View>
          {leaders.map((member) => renderMember(member))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  action: { fontFamily: "SofiaProMed", fontSize: 12 },
  card: {
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    marginHorizontal: 4,
    marginTop: 12,
    padding: 12,
  },
  group: { gap: 8 },
  groupLabel: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  head: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  manage: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  member: { alignItems: "center", flexDirection: "row", gap: 10 },
  memberCopy: { flex: 1, minWidth: 0 },
  memberName: {
    flexShrink: 1,
    fontFamily: "SofiaProMed",
    fontSize: 14,
  },
  memberNameRow: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 1,
    gap: 6,
  },
  note: { fontFamily: "SofiaProReg", fontSize: 12, lineHeight: 17 },
  tab: { fontFamily: "SofiaProMed", fontSize: 13 },
  title: { fontFamily: "SofiaProBold", fontSize: 16 },
});
