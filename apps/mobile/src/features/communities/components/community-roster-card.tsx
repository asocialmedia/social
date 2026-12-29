import { Ban, Ellipsis, Flag, Users, Shield } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { toast } from "@/components/feedback/toast";
import { DialogPanel } from "@/components/surface/dialog-panel";
import { authClient } from "@/features/auth/lib/auth-client";
import { useInstall } from "@/features/auth/state/install";
import type { ApiCallOptions } from "@/features/feed/lib/feed-api";
import { ChatTabs } from "@/features/messages/components/chat-settings";
import { surface3d } from "@/features/messages/lib/message-recipes";
import { UserListSkeleton } from "@/features/profile/components/user-list-skeleton";
import { SafetyDialog } from "@/features/settings/components/safety-dialog";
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
  loadCurrentRoster,
  topMembers,
  topMembersQuery,
} from "../lib/roster-policy";
import CommunityRoleBadge from "./community-role-badge";
import { CommunityRoleDialog } from "./community-role-dialog";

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
  const { theme, isDark } = useAppTheme();
  const card = surface3d(isDark);
  const [actionsFor, setActionsFor] = useState<{
    member: CommunityMember;
    canManage: boolean;
  } | null>(null);
  const [ranked, setRanked] = useState(false);
  const [safetyTarget, setSafetyTarget] = useState<{
    kind: "block" | "report";
    member: CommunityMember;
  } | null>(null);
  const [target, setTarget] = useState<CommunityMember | null>(null);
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

  const generation = useRef(0);
  const load = useCallback(
    async (fresh = false) => {
      generation.current += 1;
      const version = generation.current;
      const current = () => generation.current === version;
      try {
        const resolved = await options();
        if (!current()) {
          return;
        }
        const loadLeaders = async () => {
          try {
            const result = await fetchCommunityRoster(slug, resolved, {
              ...topMembersQuery,
              fresh,
            });
            if (current()) {
              setLeaders(topMembers(result?.members ?? []));
            }
          } catch {
            if (current()) {
              setLeaders([]);
            }
          }
        };
        void loadLeaders();
        const roster = await loadCurrentRoster(canModerate, (query) =>
          fetchCommunityRoster(slug, resolved, { ...query, fresh })
        );
        if (!current()) {
          return;
        }
        if (!roster) {
          setFailed(true);
          return;
        }
        setActor(roster.canModerate ? roster.membership?.role : undefined);
        setMembers(roster.members);
        setFailed(false);
      } catch {
        if (current()) {
          setFailed(true);
        }
      }
    },
    [canModerate, options, slug]
  );

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch the roster on drawer mount
    void load();
    return () => {
      generation.current += 1;
    };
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
    await load(true);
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
          size={28}
          url={member.avatarUrl}
          userId={member.id}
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
      {viewerId && viewerId !== member.id ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Options for @${member.username}`}
          style={styles.manage}
          disabled={busyUserId !== null}
          onPress={() =>
            setActionsFor({
              member,
              canManage: Boolean(
                role && rosterActions(actor, role, false).length
              ),
            })
          }
        >
          {busyUserId === member.id ? (
            <Spinner3D size={20} />
          ) : (
            <Ellipsis size={20} color={theme.dividerText} />
          )}
        </Pressable>
      ) : null}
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
      return <UserListSkeleton />;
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
      className="gap-3 rounded-2xl border p-2"
      style={{
        backgroundColor: theme.cardBg,
        borderColor: card.border,
        boxShadow: card.shadows,
      }}
    >
      <View className="flex-row items-center gap-2 px-2 pt-1.5">
        <Users color={theme.dividerText} size={16} />
        <Text
          accessibilityRole="header"
          className="font-sofiaProSoftBold text-sm"
          style={{ color: theme.inputText }}
        >
          People
        </Text>
      </View>
      {actionsFor ? (
        <DialogPanel
          description="Member options"
          title={`@${actionsFor.member.username}`}
          onClose={() => setActionsFor(null)}
        >
          {actionsFor.canManage ? (
            <Pressable
              accessibilityRole="button"
              className="min-h-12 flex-row items-center gap-3"
              onPress={() => {
                setTarget(actionsFor.member);
                setActionsFor(null);
              }}
            >
              <Shield size={18} color={theme.inputText} />
              <Text
                className="font-sofiaProSoftMed"
                style={{ color: theme.inputText }}
              >
                Manage roles
              </Text>
            </Pressable>
          ) : null}
          {(["report", "block"] as const).map((kind) => {
            const Icon = kind === "report" ? Flag : Ban;
            return (
              <Pressable
                key={kind}
                accessibilityRole="button"
                className="min-h-12 flex-row items-center gap-3"
                onPress={() => {
                  setSafetyTarget({ kind, member: actionsFor.member });
                  setActionsFor(null);
                }}
              >
                <Icon size={18} color={theme.inputText} />
                <Text
                  className="font-sofiaProSoftMed"
                  style={{ color: theme.inputText }}
                >
                  {kind === "report" ? "Report" : "Block"}
                </Text>
              </Pressable>
            );
          })}
        </DialogPanel>
      ) : null}
      {safetyTarget ? (
        <SafetyDialog
          block={safetyTarget.kind === "block"}
          close={() => setSafetyTarget(null)}
          target={{
            kind: "account",
            id: safetyTarget.member.id,
            authorId: safetyTarget.member.id,
            label: `@${safetyTarget.member.username}`,
            account: safetyTarget.member,
          }}
        />
      ) : null}
      {target && actor && viewerId ? (
        <CommunityRoleDialog
          member={target}
          actor={actor}
          viewerId={viewerId}
          onClose={() => setTarget(null)}
          onSave={(role) => {
            setTarget(null);
            void act(
              target.id,
              (resolved) =>
                setCommunityMemberRole(slug, target.id, role, resolved),
              "Role updated"
            );
          }}
        />
      ) : null}
      {!failed && members && leaders.length > 0 && (
        <ChatTabs
          compact
          options={[
            { key: "role", label: "By role" },
            { key: "aura", label: "Top by aura" },
          ]}
          value={ranked ? "aura" : "role"}
          onChange={(key) => setRanked(key === "aura")}
        />
      )}
      {ranked && !failed && members && leaders.length
        ? leaders.map((member) => renderMember(member))
        : renderMembers()}
      {(!ranked || !leaders.length) &&
      !failed &&
      members &&
      members.length > VISIBLE_LIMIT ? (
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
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 4, paddingHorizontal: 6 },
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
    fontSize: 13,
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
