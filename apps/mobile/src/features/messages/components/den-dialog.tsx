import { Image } from "expo-image";
import { Camera, Ticket, Users, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { btnSurface, premiumInput } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { uploadMedia } from "@/features/media-upload/lib/upload-client";
import {
  createConversation,
  createDen,
  ensureConversationKeys,
  fetchConversationDetail,
  fetchDenInvitePreview,
  joinDen,
  MessagesApiError,
  postConversationKeys,
} from "@/features/messages/lib/client";
import type { DenInvitePreview } from "@/features/messages/lib/client";
import {
  DEN_LIMITS,
  validateDenDescription,
  validateDenName,
} from "@/features/messages/lib/den-forms";
import {
  denJoinActionLabel,
  denJoinDescription,
  denJoinFailure,
  denJoinFailureCopy,
  denJoinOutcome,
  denJoinTitle,
} from "@/features/messages/lib/den-invite";
import type { DenJoinFailure } from "@/features/messages/lib/den-invite";
import { HistoryThrottledError } from "@/features/messages/lib/history-throttle";
import { denCreateRoom } from "@/features/messages/lib/member-picker-rules";
import type { PickerPerson } from "@/features/messages/lib/member-picker-rules";
import type { MessageConversationData } from "@/features/messages/lib/types";
import { useMessagesIdentity } from "@/features/messages/state/message-identity";
import {
  pickProfileImage,
  stabilizePickedImage,
} from "@/features/profile/lib/profile-media";
import {
  SettingsButton,
  SettingsCard,
  SettingsCardHeading,
} from "@/features/settings/components/settings-ui";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { MemberPicker, MemberPickerSearch } from "./member-picker";
import { MessageSheet } from "./message-sheet";

export function DenDialog({
  mode,
  onClose,
  onOpen,
  initialCode = "",
}: {
  mode: "create" | "join";
  onClose: () => void;
  onOpen: (id: string) => void;
  initialCode?: string;
}) {
  const { theme, isDark } = useAppTheme();
  const { user } = useSessionContext();
  const { privateKey, status } = useMessagesIdentity();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [query, setQuery] = useState(initialCode);
  const [selected, setSelected] = useState<PickerPerson[]>([]);
  const [preview, setPreview] = useState<DenInvitePreview | null>(null);
  // A refused join preview or press. The banner error below stays for
  // create-mode failures; join-mode failures render the failure screen copy.
  const [joinFailure, setJoinFailure] = useState<DenJoinFailure | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(Boolean(initialCode.trim()));
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const created = useRef<MessageConversationData | null>(null);
  const [avatarMediaId, setAvatarMediaId] = useState<string | null>(null);
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  const handleAvatar = async () => {
    if (pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const picked = await pickProfileImage("avatar");
      if (picked) {
        const stable = stabilizePickedImage(picked);
        const uploaded = await uploadMedia(stable.source, {
          purpose: "avatar",
          waitForProcessing: true,
        });
        setAvatarMediaId(uploaded.mediaId);
        setAvatarUri(stable.source.uri);
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Couldn't upload this photo. Try again."
      );
    }
    pending.current = false;
    setBusy(false);
  };
  const tile = btnSurface(isDark).resting;
  const updateInvite = (value: string) => {
    setQuery(value);
    setChecking(Boolean(value.trim()));
    setPreview(null);
    setJoinFailure(null);
    setError(null);
  };
  useEffect(() => {
    // Create mode fetching lives in MemberPicker; this effect only resolves
    // join-code previews.
    if (mode === "create") {
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      if (!query.trim()) {
        setPreview(null);
        return;
      }
      setChecking(true);
      setPreview(null);
      setJoinFailure(null);
      setError(null);
      try {
        const options = {
          apiBase: getApiBaseUrl(),
          cookie: await authClient.getCookie(),
        };
        // Links are lowercase and unambiguous; a pasted code is normalized the
        // same way the server normalizes before comparing.
        const code = query.trim().toLowerCase().split("/").at(-1) ?? query;
        const result = await fetchDenInvitePreview(code, options);
        if (active) {
          setPreview(result);
        }
      } catch (caughtError) {
        if (active) {
          if (caughtError instanceof HistoryThrottledError) {
            setJoinFailure("rate-limited");
          } else if (caughtError instanceof MessagesApiError) {
            const failure = denJoinFailure(
              caughtError.status,
              caughtError.code
            );
            // A preview refusal is a state, not a banner: the screen says the
            // dead end rather than erroring.
            setJoinFailure(failure);
            if (failure === "unavailable") {
              setError("Couldn't check this code. Try again.");
            }
          } else {
            setError(
              caughtError instanceof Error
                ? caughtError.message
                : "Couldn't check this code. Try again."
            );
          }
        }
      }
      if (active) {
        setChecking(false);
      }
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [mode, query]);
  const handleSubmit = async () => {
    if (pending.current || !privateKey || !user) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      let id: string;
      if (mode === "create") {
        if (!created.current) {
          const result = await createDen(
            {
              avatarMediaId,
              description: description.trim(),
              memberIds: selected.map((person) => person.id),
              name: name.trim(),
            },
            options
          );
          created.current = result.conversation;
          setCreatedId(result.conversation.id);
        }
        const conversation = created.current;
        ({ id } = conversation);
        const key = await ensureConversationKeys(
          conversation,
          privateKey,
          user.id,
          {
            postKeys: (target, keys) =>
              postConversationKeys(target, keys, options),
            refreshConversation: async () => {
              const detail = await fetchConversationDetail(id, options);
              return detail.conversation;
            },
          }
        );
        if (!key) {
          setError(
            "The den was created. Try again to finish setting up its messages."
          );
          pending.current = false;
          setBusy(false);
          return;
        }
      } else {
        // The POST succeeds for members too, answering the same conversation,
        // so opening it is the whole outcome for both joinable and
        // already-member.
        const code = query.trim().toLowerCase().split("/").at(-1) ?? query;
        try {
          const result = await joinDen(code, options);
          id = result.conversationId;
        } catch (pressError) {
          if (pressError instanceof HistoryThrottledError) {
            setJoinFailure("rate-limited");
          } else if (pressError instanceof MessagesApiError) {
            setJoinFailure(denJoinFailure(pressError.status, pressError.code));
          } else {
            setError(
              pressError instanceof Error
                ? pressError.message
                : "Couldn't complete this. Please try again."
            );
          }
          pending.current = false;
          setBusy(false);
          return;
        }
      }
      onOpen(id);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Couldn't complete this. Please try again."
      );
    }
    pending.current = false;
    setBusy(false);
  };
  // Ask the den's owner for a new invite: open (or create) the DM first, so a
  // refusal is answered while this screen is still on the stack. The deep link
  // the messages page reads then finds the same conversation.
  const handleAskOwner = async () => {
    const ownerId = preview?.den.ownerId;
    if (!ownerId || !user || pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      const { conversation } = await createConversation(ownerId, options);
      onOpen(conversation.id);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Couldn't open a chat with the owner. Try again."
      );
    }
    pending.current = false;
    setBusy(false);
  };
  // The join screen's state, decided from the preview before anybody commits.
  // Null until a code resolves; full is decided here from the member count,
  // and the POST can only confirm or refuse.
  const outcome =
    mode === "join" && !joinFailure ? denJoinOutcome({ preview }) : null;
  const joinAction = outcome ? denJoinActionLabel(outcome, busy) : null;
  // Name/description rules mirror web's create-den-dialog through the shared
  // den-forms validators, so a refusal the server would make is said here.
  const nameError =
    mode === "create" && name.length > 0 ? validateDenName(name) : null;
  const descriptionError =
    mode === "create" && description.length > 0
      ? validateDenDescription(description)
      : null;
  const canSubmit =
    status === "ready" &&
    !busy &&
    !checking &&
    (mode === "create"
      ? validateDenName(name) === null &&
        selected.length > 0 &&
        !descriptionError
      : joinAction !== null);
  let submitLabel = "Join den";
  if (mode === "create") {
    submitLabel = "Create den";
  } else if (joinAction) {
    submitLabel = joinAction;
  }
  if (busy) {
    submitLabel = "Please wait…";
  }
  const frozen = busy || Boolean(createdId);
  return (
    <MessageSheet
      title={mode === "create" ? "New den" : "Join a den"}
      open
      onClose={onClose}
      busy={busy}
      footer={
        <View className="flex-row gap-3">
          <View className="flex-1">
            <SettingsButton
              block
              radius={14}
              tone="gray"
              label="Cancel"
              disabled={busy}
              onPress={onClose}
            />
          </View>
          <View className="flex-1">
            <SettingsButton
              block
              radius={14}
              label={submitLabel}
              disabled={!canSubmit}
              onPress={handleSubmit}
            />
          </View>
        </View>
      }
    >
      {mode === "create" ? (
        <>
          <SettingsCard style={{ gap: 14 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Choose den photo"
              disabled={frozen}
              onPress={handleAvatar}
              className="flex-row items-center gap-3 active:opacity-75"
            >
              <Gradient3D
                colors={tile.colors}
                shadows={tile.shadows}
                radius={20}
                style={{ height: 64, width: 64 }}
              >
                {avatarUri ? (
                  <Image
                    source={avatarUri}
                    style={{ height: 56, width: 56, borderRadius: 16 }}
                  />
                ) : (
                  <Camera size={25} color={tile.text} />
                )}
              </Gradient3D>
              <View className="min-w-0 flex-1 gap-1">
                <Text
                  className="font-sofiaProSoftBold text-base"
                  style={{ color: theme.inputText }}
                >
                  {avatarUri ? "Change photo" : "Choose a photo"}
                </Text>
                <Text
                  className="font-sofiaProSoft text-xs"
                  style={{ color: theme.dividerText }}
                >
                  Leave it blank to show member avatars.
                </Text>
              </View>
            </Pressable>
            <DenField
              label="Den name"
              placeholder="Name your den"
              value={name}
              onChange={setName}
              limit={DEN_LIMITS.nameMax}
              error={nameError}
              disabled={frozen}
            />
            <DenField
              label="Description"
              placeholder="What’s this den about? (optional)"
              value={description}
              onChange={setDescription}
              limit={DEN_LIMITS.descriptionMax}
              error={descriptionError}
              disabled={frozen}
              multiline
            />
          </SettingsCard>
          <SettingsCard style={{ gap: 12 }}>
            <SettingsCardHeading
              icon={Users}
              title="Members"
              description={
                selected.length
                  ? `${selected.length + 1} of ${denCreateRoom() + 1} members, including you`
                  : "Add at least one other person."
              }
            />
            {selected.length ? (
              <View className="flex-row flex-wrap gap-2">
                {selected.map((person) => (
                  <Pressable
                    key={person.id}
                    disabled={frozen}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${person.displayName}`}
                    onPress={() =>
                      setSelected((current) =>
                        current.filter((entry) => entry.id !== person.id)
                      )
                    }
                    className="max-w-full active:opacity-70"
                  >
                    <Gradient3D
                      colors={tile.colors}
                      shadows={tile.shadows}
                      style={{
                        flexDirection: "row",
                        gap: 6,
                        padding: 5,
                        paddingRight: 10,
                      }}
                    >
                      <UserAvatar
                        size={24}
                        url={person.avatarUrl}
                        userId={person.id}
                      />
                      <Text
                        numberOfLines={1}
                        className="font-sofiaProSoftMed shrink text-sm"
                        style={{ color: tile.text }}
                      >
                        {person.displayName}
                      </Text>
                      <X color={tile.text} size={14} />
                    </Gradient3D>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <MemberPickerSearch
              onChange={setQuery}
              placeholder="Search people…"
              value={query}
            />
            <MemberPicker
              disabled={busy || Boolean(createdId)}
              excludeIds={selected.map((person) => person.id)}
              maxSelected={denCreateRoom()}
              onToggle={(person) =>
                setSelected((current) => {
                  if (current.some((entry) => entry.id === person.id)) {
                    return current.filter((entry) => entry.id !== person.id);
                  }
                  return current.length < denCreateRoom()
                    ? [...current, person]
                    : current;
                })
              }
              query={query}
              selectedIds={selected.map((person) => person.id)}
              userId={user?.id ?? null}
            />
          </SettingsCard>
        </>
      ) : (
        <>
          <SettingsCard style={{ gap: 16 }}>
            <SettingsCardHeading
              icon={Ticket}
              title="Your invitation"
              description="Paste a link or enter the code you received."
            />
            <DenField
              label="Invite code"
              value={query}
              onChange={updateInvite}
              placeholder="Code or invite link"
              disabled={busy}
              invite
            />
          </SettingsCard>
          {query.trim() ? (
            <SettingsCard style={{ gap: 12 }}>
              <JoinState
                checking={checking}
                error={error}
                failure={joinFailure}
                onAction={onClose}
                onAskOwner={handleAskOwner}
                outcome={outcome}
                query={query}
              />
            </SettingsCard>
          ) : null}
        </>
      )}
      {mode === "create" && error ? (
        <Text
          accessibilityRole="alert"
          style={{
            color: theme.errorBannerText,
            fontFamily: "SofiaProReg",
          }}
        >
          {error}
        </Text>
      ) : null}
    </MessageSheet>
  );
}

// The join screen's body, driven by the preview outcome or a join refusal.
// Mirrors the web client-join-den states: the title and body come from
// den-invite, the submit button above only exists for joinable/already-member,
// and an expired code names the den and offers the owner.
function JoinState({
  checking,
  error,
  failure,
  onAction,
  onAskOwner,
  outcome,
  query,
}: {
  checking: boolean;
  error: string | null;
  failure: DenJoinFailure | null;
  onAction: () => void;
  onAskOwner: () => void;
  outcome: ReturnType<typeof denJoinOutcome> | null;
  query: string;
}) {
  const { theme } = useAppTheme();
  const muted = { color: theme.dividerText };
  if (checking) {
    return (
      <View
        accessibilityLabel="Checking invitation"
        accessibilityState={{ busy: true }}
        className="gap-2 py-1"
      >
        <View
          className="h-4 w-2/3 rounded-md"
          style={{ backgroundColor: theme.dividerLine }}
        />
        <View
          className="h-3 w-1/2 rounded-md"
          style={{ backgroundColor: theme.dividerLine }}
        />
      </View>
    );
  }
  if (failure) {
    const copy = denJoinFailureCopy(failure);
    return (
      <View style={{ gap: 4 }}>
        <JoinTitle text={copy.title} />
        <Text style={[muted, { fontFamily: "SofiaProReg", fontSize: 14 }]}>
          {copy.description}
        </Text>
        {copy.actionLabel ? (
          <Text style={{ color: theme.inputText, fontFamily: "SofiaProMed" }}>
            <Text
              accessibilityRole="link"
              onPress={onAction}
              style={{ textDecorationLine: "underline" }}
            >
              {copy.actionLabel}
            </Text>
          </Text>
        ) : null}
      </View>
    );
  }
  if (!outcome || outcome.kind === "invalid") {
    if (!query.trim()) {
      return null;
    }
    const invalid = { kind: "invalid", reason: "unknown-code" } as const;
    return (
      <View style={{ gap: 4 }}>
        <JoinTitle text={denJoinTitle(invalid)} />
        <Text style={[muted, { fontFamily: "SofiaProReg", fontSize: 14 }]}>
          {denJoinDescription(invalid)}
        </Text>
      </View>
    );
  }
  if (outcome.kind === "expired") {
    return (
      <View style={{ gap: 4 }}>
        <JoinTitle text={denJoinTitle(outcome)} />
        <Text style={[muted, { fontFamily: "SofiaProReg", fontSize: 14 }]}>
          {denJoinDescription(outcome)}
        </Text>
        {outcome.den.ownerId ? (
          <Text style={{ color: theme.inputText, fontFamily: "SofiaProMed" }}>
            <Text
              accessibilityLabel="Ask the owner for a new invite"
              accessibilityRole="link"
              onPress={onAskOwner}
              style={{ textDecorationLine: "underline" }}
            >
              Ask the owner for a new invite
            </Text>
          </Text>
        ) : null}
      </View>
    );
  }
  if (outcome.kind === "banned") {
    return (
      <View style={{ gap: 4 }}>
        <JoinTitle text={denJoinTitle(outcome)} />
        <Text style={[muted, { fontFamily: "SofiaProReg", fontSize: 14 }]}>
          {denJoinDescription(outcome)}
        </Text>
      </View>
    );
  }
  return (
    <View style={{ gap: 4 }}>
      <JoinTitle text={outcome.den.name ?? "Den"} />
      <Text style={[muted, { fontFamily: "SofiaProReg", fontSize: 14 }]}>
        {denJoinDescription(outcome)}
      </Text>
      <Text style={[muted, { fontFamily: "SofiaProReg", fontSize: 12 }]}>
        {outcome.den.memberCount} members
      </Text>
      {error ? (
        <Text
          accessibilityRole="alert"
          style={{
            color: theme.errorBannerText,
            fontFamily: "SofiaProReg",
          }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function JoinTitle({ text }: { text: string }) {
  const { theme } = useAppTheme();
  return (
    <Text
      style={{
        color: theme.inputText,
        fontFamily: "SofiaProBold",
        fontSize: 20,
      }}
    >
      {text}
    </Text>
  );
}

function DenField({
  label,
  value,
  onChange,
  placeholder,
  limit,
  multiline = false,
  error,
  disabled,
  invite = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  limit?: number;
  multiline?: boolean;
  disabled: boolean;
  error?: string | null;
  invite?: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const [focused, setFocused] = useState(false);
  const field = premiumInput(isDark, focused);
  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between gap-2">
        <Text
          className="font-sofiaProSoftMed text-sm"
          style={{ color: theme.inputText }}
        >
          {label}
        </Text>
        {limit ? (
          <Text
            style={{ color: theme.dividerText }}
            className="font-sofiaProSoft text-xs tabular-nums"
          >
            {value.length}/{limit}
          </Text>
        ) : null}
      </View>
      <TextInput
        accessibilityLabel={invite ? "Den invite code" : label}
        editable={!disabled}
        maxLength={limit}
        autoCapitalize={invite ? "none" : "sentences"}
        autoCorrect={!invite}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={field.placeholder}
        multiline={multiline}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className="font-sofiaProSoft min-h-12 rounded-xl px-3 py-3 text-base"
        style={{
          backgroundColor: field.background,
          color: field.text,
          boxShadow: field.shadows,
          minHeight: multiline ? 80 : 46,
          textAlignVertical: multiline ? "top" : "center",
        }}
      />
      {error ? (
        <Text
          accessibilityRole="alert"
          className="font-sofiaProSoft text-xs"
          style={{ color: theme.errorBannerText }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}
