import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import { Directory as FileDirectory } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { fetch as privateFetch } from "expo/fetch";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import QRCode from "react-native-qrcode-svg";

import { authClient } from "@/features/auth/lib/auth-client";
import type { ApiCallOptions } from "@/features/feed/lib/feed-api";
import { surface3d } from "@/features/messages/lib/message-recipes";
import { nativeDen } from "@/features/messages/lib/native-den";
import type { Membership } from "@/features/messages/lib/native-den";
import {
  nativeEnrollment,
  pilotEndpoint,
  UnverifiedSessionError,
} from "@/features/messages/lib/native-enrollment";
import type { PrivateFile } from "@/features/messages/lib/native-files";
import {
  ChangedDeviceError,
  nativeThread,
} from "@/features/messages/lib/native-thread";
import { useScreenForeground } from "@/lib/lifecycle/use-screen-foreground";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { useAppTheme } from "@/theme";

import { secureMessaging } from "../../../../modules/secure-messaging/src";
import { readThreadMembership } from "../lib/thread-membership";
import { useNativeChatLifecycle } from "./chat-lifecycle-state";
import { PrivateArchiveTransfer } from "./private-archive-transfer";

const sessionWarning =
  "Couldn’t verify your login. Check your session, then refresh private messages to finish any pending send before composing it again.";

type Session = Awaited<ReturnType<typeof nativeEnrollment>>;
type Directory = Awaited<ReturnType<Session["refresh"]>>;

function messageSender(sender: string, actor: string, den: boolean) {
  if (sender === actor) {
    return "You";
  }
  return den ? sender : "Them";
}

function denInstructions(active: boolean, owner: boolean) {
  if (active) {
    return "Verified group. Replacing devices requires a fresh code from every participating device.";
  }
  return owner
    ? "Verify each device in person. Paste a code for every other participating device, one per line. Give the resulting invitation to those members in person."
    : "Prepare a code and show it to the owner in person. Check the invitation with the owner before pasting it here.";
}

interface DeviceProps {
  membershipSeq?: number;
  actor: string;
  den?: Membership;
  peer?: string;
  room: string;
}

export function PrivateDevices(props: DeviceProps) {
  const { options, snapshot, fresh, refresh } = useNativeChatLifecycle();
  const enabled = Boolean(
    secureMessaging &&
    options &&
    fresh &&
    snapshot &&
    !snapshot.activeSession &&
    (!secureMessaging.pilot ||
      (snapshot.privateDeliveryPilot && pilotEndpoint(options.apiBase)))
  );
  return (
    <DevicePanel
      {...props}
      enabled={enabled}
      options={options}
      refresh={refresh}
      privateOnly={Boolean(snapshot?.privateDeliveryVersion)}
    />
  );
}

// Community threads use the invited roster endpoint, not a DM lifecycle.
export function PrivateThreadDevices({
  room,
  actor,
}: {
  room: string;
  actor: string;
}) {
  const foreground = useScreenForeground();
  const apiBase = getApiBaseUrl();
  const [revision, setRevision] = useState(0);
  if (
    !foreground ||
    !secureMessaging ||
    (secureMessaging.pilot && !pilotEndpoint(apiBase))
  ) {
    return null;
  }
  return (
    <ThreadRoster
      key={JSON.stringify([actor, room, apiBase, revision])}
      room={room}
      actor={actor}
      apiBase={apiBase}
      refresh={() => setRevision((current) => current + 1)}
    />
  );
}

function ThreadRoster({
  actor,
  room,
  apiBase,
  refresh,
}: {
  actor: string;
  room: string;
  apiBase: string;
  refresh: () => void;
}) {
  const [access, setAccess] = useState<{
    options: ApiCallOptions;
    den: Membership;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const load = async () => {
      const cookie = await authClient.getCookie();
      if (!cookie || controller.signal.aborted) {
        return;
      }
      const response = await privateFetch(
        `${apiBase}/api/messages/conversations/${encodeURIComponent(room)}/secure`,
        {
          headers: withAuthHeaders({ "Cache-Control": "no-store" }, cookie),
          signal: controller.signal,
          redirect: "error",
        }
      );
      if (!response.ok) {
        return;
      }
      const den = readThreadMembership(await response.json(), actor);
      if (den && !controller.signal.aborted) {
        setAccess({ den, options: { apiBase, cookie } });
      }
    };
    void load()
      .catch(() => setAccess(null))
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [actor, room, apiBase]);
  return access ? (
    <DevicePanel
      key={access.den.version}
      actor={actor}
      room={room}
      den={access.den}
      options={access.options}
      enabled
      refresh={refresh}
    />
  ) : null;
}

function DevicePanel({
  actor,
  den,
  peer,
  room,
  membershipSeq = 0,
  options,
  enabled,
  refresh,
  privateOnly = false,
}: DeviceProps & {
  options: ApiCallOptions | null;
  enabled: boolean;
  refresh: () => void;
  privateOnly?: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const [state, setState] = useState<{
    code: string;
    directCode?: string;
    device: string;
    devices: Directory;
    checkpoint?: string;
  }>();
  const [delivery, setDelivery] =
    useState<
      Awaited<ReturnType<ReturnType<typeof nativeThread>["deliveryConsent"]>>
    >();
  const [confirmDelivery, setConfirmDelivery] = useState(false);
  const [transcript, setTranscript] =
    useState<Awaited<ReturnType<ReturnType<typeof nativeThread>["refresh"]>>>();
  const [savedPage, setSavedPage] =
    useState<
      Awaited<ReturnType<ReturnType<typeof nativeThread>["savedHistory"]>>
    >();
  const [query, setQuery] = useState("");
  const [results, setResults] =
    useState<Awaited<ReturnType<ReturnType<typeof nativeThread>["search"]>>>();
  const [group, setGroup] = useState<{
    code?: string;
    previous: string[];
    active: boolean;
  }>();
  const [archive, setArchive] = useState<{
    id: string;
    before?: number;
    lines: NonNullable<typeof transcript>["lines"];
  }>();
  const [file, setFile] = useState<PrivateFile>();
  const pendingDraft = useRef<string | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const [codes, setCodes] = useState("");
  const [value, setValue] = useState("");
  const [showCleanup, setShowCleanup] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  if (!secureMessaging || !options || !enabled) {
    return null;
  }
  const panel = surface3d(isDark);
  async function chooseFile() {
    setShowCleanup(false);
    setBusy(true);
    setNotice("");
    try {
      const result = await DocumentPicker.getDocumentAsync({
        multiple: false,
        copyToCacheDirectory: false,
      });
      if (!result.canceled) {
        const [picked] = result.assets;
        if (
          !picked.uri.startsWith("content:") ||
          picked.name.length > 255 ||
          picked.size === 0 ||
          (picked.size ?? 0) > 32 * 1024 * 1024
        ) {
          setNotice(
            "Select a local file up to 32 MiB with a shorter filename."
          );
        } else {
          setFile({ name: picked.name, uri: picked.uri });
        }
      }
    } catch {
      setNotice("Couldn’t choose a file.");
    }
    setBusy(false);
  }
  async function exchange(
    action:
      | "verify"
      | "read"
      | "send"
      | "search"
      | "older"
      | { consent: "status" | "approve" | "withdraw" }
      | "clearDelivered"
      | "prepare"
      | { archiveId: string; recipient?: string; before?: number }
      | { saved: true; before?: number }
      | { recipient: string }
      | {
          line: NonNullable<typeof transcript>["lines"][number];
          part: "file" | "thumbnail";
        }
  ) {
    if (
      !secureMessaging ||
      !options ||
      (!peer && !den) ||
      !state?.devices ||
      busy
    ) {
      return;
    }
    setShowCleanup(false);
    setBusy(true);
    setNotice("");
    try {
      const session = await nativeEnrollment(
        secureMessaging,
        actor,
        room,
        secureMessaging.pilot
          ? { ...options, baseFetch: privateFetch }
          : options,
        state.device
      );
      const client = secureMessaging;
      const loadDen = (membership: Membership) =>
        nativeDen(client, session, membership, SecureStore, Crypto.randomUUID);
      let manager = den ? await loadDen(den) : undefined;
      if (typeof action === "object" && "archiveId" in action) {
        if (manager) {
          if (action.recipient) {
            const folder = await FileDirectory.pickDirectoryAsync();
            await manager.exportPrevious(
              action.archiveId,
              action.recipient,
              folder.uri
            );
            setNotice("Earlier group text archive saved.");
          } else {
            const earlier = action.before
              ? await manager.savedHistory(action.archiveId, action.before)
              : undefined;
            const lines =
              earlier?.lines ?? (await manager.history(action.archiveId));
            const previousBoundary =
              lines.length === 50 ? lines[0].sequence : undefined;
            setArchive({
              id: action.archiveId,
              lines,
              before: earlier ? earlier.before : previousBoundary,
            });
            setSavedPage(undefined);
          }
        }
        setBusy(false);
        return;
      }
      setArchive(undefined);
      if (action === "prepare" || action === "verify" || action === "read") {
        setSavedPage(undefined);
      }
      if (action === "prepare" && manager) {
        setDelivery(undefined);
        setConfirmDelivery(false);
        const code = await manager.setupCode();
        setGroup({ code, previous: manager.previous, active: false });
        setTranscript(undefined);
        setResults(undefined);
        setCodes("");
        setBusy(false);
        return;
      }
      if (action === "verify" && manager && den) {
        await manager.verify(codes);
        setCodes("");
        manager = await loadDen(den);
        setTranscript(undefined);
        setResults(undefined);
        setGroup({
          code: manager.invitation,
          previous: manager.previous,
          active: manager.active,
        });
      }
      const direct = peer
        ? nativeThread(client, session, peer, SecureStore, Crypto.randomUUID)
        : undefined;
      const thread = direct ?? manager?.currentThread();
      if (!thread) {
        setBusy(false);
        return;
      }
      if (typeof action === "object" && "saved" in action) {
        setSavedPage(await thread.savedHistory(action.before));
        setTranscript(undefined);
        setResults(undefined);
        setQuery("");
        setBusy(false);
        return;
      }
      if (typeof action === "object" && "consent" in action) {
        setConfirmDelivery(false);
        const result = await thread.deliveryConsent(
          action.consent,
          den?.version ?? membershipSeq
        );
        setDelivery(result);
        if (result.version) {
          refresh();
        }
        setBusy(false);
        return;
      }
      if (action === "clearDelivered") {
        const { cleared } = await thread.clearDelivered();
        setNotice(
          cleared > 0
            ? `Removed ${cleared} from the relay.`
            : "No delivered copies left to remove."
        );
        setBusy(false);
        return;
      }
      if (typeof action === "object") {
        const folder = await FileDirectory.pickDirectoryAsync();
        if ("recipient" in action) {
          await thread.exportHistory(action.recipient, folder.uri);
          setNotice("Encrypted text archive saved.");
          setBusy(false);
          return;
        }
        await thread.download(action.line, action.part, folder.uri);
        setNotice("Decrypted copy saved to your chosen folder.");
        setBusy(false);
        return;
      }
      if (action === "search" || action === "older") {
        const page = await thread.search(
          query,
          action === "older" ? results?.before : undefined
        );
        setResults(page);
        setBusy(false);
        return;
      }
      setResults(undefined);
      setQuery("");
      if (action === "verify" && direct) {
        await direct.verify(codes);
        setCodes("");
      }
      const page =
        action === "send"
          ? await thread.send(
              draft,
              (id) => {
                pendingDraft.current = id;
              },
              file
            )
          : await thread.refresh();
      // A timeout can be confirmed by a later refresh. A rejection keeps both inputs.
      const pending = pendingDraft.current;
      if (
        pending &&
        (page.confirmedId === pending ||
          page.lines.some(
            (line) =>
              line.id === pending &&
              line.sender === actor &&
              line.senderDevice === state.device
          ))
      ) {
        pendingDraft.current = undefined;
        setDraft("");
        setFile(undefined);
      }
      setTranscript(page);
      if (page.more) {
        setNotice("Refresh to read more before sending.");
      }
    } catch (error) {
      if (error instanceof UnverifiedSessionError) {
        setSavedPage(undefined);
        setTranscript(undefined);
        setResults(undefined);
        setNotice(sessionWarning);
        setBusy(false);
        return;
      }
      if (error instanceof ChangedDeviceError) {
        setTranscript(undefined);
        setResults(undefined);
        setNotice(
          den
            ? "Group membership changed or a device is unverified. Refresh linked devices and check the group with the owner in person."
            : "A device changed or is unverified. Check the new codes in person before exchanging more messages."
        );
        setBusy(false);
        return;
      }
      if (
        typeof action === "object" &&
        ("saved" in action || ("archiveId" in action && !action.recipient))
      ) {
        setNotice("Couldn’t read saved text on this device.");
        setBusy(false);
        return;
      }
      if (typeof action === "object" && "consent" in action) {
        setConfirmDelivery(false);
        setDelivery(undefined);
        setNotice(
          "Couldn’t confirm delivery mode. Check the current group, auto-delete and incognito settings, then refresh."
        );
        setBusy(false);
        return;
      }
      if (action === "clearDelivered") {
        setNotice(
          "Couldn’t confirm removal. Refresh private messages and try again."
        );
        setBusy(false);
        return;
      }
      if (typeof action === "object" && "recipient" in action) {
        setNotice(
          "Archive wasn’t saved. Check the public recipient, folder and saved history."
        );
        setBusy(false);
        return;
      }
      if (typeof action === "object" && "part" in action) {
        setNotice(
          "The file wasn’t saved. Check the selected folder and private connection."
        );
        setBusy(false);
        return;
      }
      setResults(undefined);
      if (action === "search" || action === "older") {
        setNotice("Couldn’t search this device. Enter 2 to 256 characters.");
        setBusy(false);
        return;
      }
      setTranscript(undefined);
      setNotice(
        "Refresh before retrying. Check both devices’ verification codes and the relay."
      );
    }
    setBusy(false);
  }
  async function run(action: "refresh" | "approve" | "revoke") {
    if (!secureMessaging || !options || busy) {
      return;
    }
    setShowCleanup(false);
    setBusy(true);
    setNotice("");
    try {
      const session = await nativeEnrollment(
        secureMessaging,
        actor,
        room,
        secureMessaging.pilot
          ? { ...options, baseFetch: privateFetch }
          : options,
        state?.device
      );
      if (action === "approve") {
        await session.approve(value.trim());
        setValue("");
        setNotice("Approved for five minutes. Refresh the other device.");
      } else {
        const devices =
          action === "revoke"
            ? await session.revoke(confirm)
            : await session.refresh();
        const manager =
          den && devices
            ? await nativeDen(
                secureMessaging,
                session,
                den,
                SecureStore,
                Crypto.randomUUID
              )
            : undefined;
        setArchive(undefined);
        setSavedPage(undefined);
        setGroup(
          manager
            ? {
                active: manager.active,
                code: manager.invitation,
                previous: manager.previous,
              }
            : undefined
        );
        const directCode = peer
          ? nativeThread(
              secureMessaging,
              session,
              peer,
              SecureStore,
              Crypto.randomUUID
            ).code
          : undefined;
        setTranscript(undefined);
        setResults(undefined);
        setQuery("");
        setState({
          checkpoint: session.checkpoint,
          code: session.code,
          directCode,
          device: session.device,
          devices,
        });
        setConfirm("");
      }
    } catch (error) {
      setState(undefined);
      setConfirm("");
      setNotice(
        error instanceof UnverifiedSessionError
          ? sessionWarning
          : "Couldn’t verify these devices. Check the account and relay, then try again."
      );
    }
    setBusy(false);
  }
  const visiblePage = savedPage ?? transcript;
  const pageLabel = savedPage
    ? "Saved messages on this device"
    : "Last 50 on this device";
  const activeExport = visiblePage?.lines.length
    ? (recipient: string) => exchange({ recipient })
    : undefined;
  const label = { color: theme.inputText, fontFamily: "SofiaProMed" };
  return (
    <View
      style={{
        backgroundColor: panel.background,
        boxShadow: panel.shadows,
        padding: 16,
        borderRadius: 16,
        gap: 12,
      }}
    >
      <Text style={label}>
        Private messaging devices ·{" "}
        {secureMessaging.pilot ? "Pilot" : "Development"}
      </Text>
      <Text style={{ color: theme.dividerText }}>
        This separate device identity leaves existing chats and login unchanged.
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => run("refresh")}
      >
        <Text style={label}>
          {state ? "Refresh linked devices" : "Set up this Android device"}
        </Text>
      </Pressable>
      {state && !state.devices ? (
        <View>
          <Text style={label}>
            Use a linked device to approve this code in person. Revoked devices
            cannot rejoin.
          </Text>
          <View style={{ alignSelf: "center" }}>
            <QRCode value={state.code} size={224} quietZone={20} />
          </View>
          <Text selectable style={label}>
            {state.code}
          </Text>
        </View>
      ) : null}
      {state?.devices ? (
        <View style={{ gap: 12 }}>
          {state.checkpoint ? (
            <View style={{ gap: 4 }}>
              <Text style={label}>Verified directory checkpoint</Text>
              <Text selectable style={{ color: theme.dividerText }}>
                {state.checkpoint}
              </Text>
              <Text style={{ color: theme.dividerText }}>
                Matching versions must have the same code. Use the offline
                auditor for different versions.
              </Text>
            </View>
          ) : null}
          {state.devices.map((entry) => (
            <View key={entry.device} style={{ gap: 4 }}>
              <Text selectable style={label}>
                {entry.device === state.device
                  ? "This device"
                  : "Linked device"}{" "}
                · {entry.device}
              </Text>
              <Text selectable style={{ color: theme.dividerText }}>
                {entry.fingerprint}
              </Text>
              {entry.device === state.device ? null : (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => {
                    if (confirm === entry.device) {
                      void run("revoke");
                    } else {
                      setConfirm(entry.device);
                    }
                  }}
                >
                  <Text style={label}>
                    {confirm === entry.device ? "Confirm revocation" : "Revoke"}
                  </Text>
                </Pressable>
              )}
            </View>
          ))}
          <Text style={label}>Approve only a code from your own device.</Text>
          <TextInput
            accessibilityLabel="Device linking code"
            placeholder="Paste linking code"
            placeholderTextColor={theme.dividerText}
            style={label}
            value={value}
            onChangeText={setValue}
            maxLength={1024}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
          />
          <Pressable
            accessibilityRole="button"
            disabled={busy || !value.trim()}
            onPress={() => run("approve")}
          >
            <Text style={label}>Approve device</Text>
          </Pressable>
        </View>
      ) : null}
      {state?.devices && (state.directCode || group) ? (
        <View style={{ gap: 12 }}>
          <Text style={label}>
            {group ? "Private Den messages" : "Private direct messages"} ·
            Development
          </Text>
          {group ? (
            <View style={{ gap: 10 }}>
              <Text style={{ color: theme.dividerText }}>
                {denInstructions(group.active, actor === den?.owner)}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => exchange("prepare")}
              >
                <Text style={label}>
                  {group.active
                    ? "Prepare replacement group"
                    : "Prepare device code"}
                </Text>
              </Pressable>
              {group.code ? (
                <View>
                  <Text style={label}>
                    {group.active
                      ? "Verified invitation"
                      : "This device’s code"}
                  </Text>
                  <Text selectable style={label}>
                    {group.code}
                  </Text>
                </View>
              ) : null}
              {group.previous.map((id) => (
                <Pressable
                  key={id}
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => exchange({ archiveId: id })}
                >
                  <Text style={label}>View earlier group · {id}</Text>
                </Pressable>
              ))}
              {archive ? (
                <View style={{ gap: 6 }}>
                  <Text style={label}>
                    Earlier messages · {archive.id} · Read only
                  </Text>
                  {archive.lines.map((line) => (
                    <Text key={line.sequence} style={label}>
                      {line.sender} · {line.text}
                    </Text>
                  ))}
                  {archive.before ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() =>
                        exchange({
                          archiveId: archive.id,
                          before: archive.before,
                        })
                      }
                    >
                      <Text style={label}>Read older group messages</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => setArchive(undefined)}
                  >
                    <Text style={label}>Close earlier messages</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              <Text style={{ color: theme.dividerText }}>
                Exchange codes in person. Include every trusted receiving
                device, one code per line. Both sides must verify before
                sending. Only those devices will receive new messages.
              </Text>
              {state.directCode ? (
                <View style={{ alignSelf: "center" }}>
                  <QRCode value={state.directCode} size={224} quietZone={20} />
                </View>
              ) : null}
              <Text selectable style={label}>
                {state.directCode}
              </Text>
            </View>
          )}
          {group?.active ? null : (
            <View style={{ gap: 8 }}>
              <TextInput
                accessibilityLabel={
                  group
                    ? "Den verification codes or invitation"
                    : "Direct message verification codes"
                }
                multiline
                placeholder="Paste verified codes"
                placeholderTextColor={theme.dividerText}
                style={label}
                value={codes}
                onChangeText={setCodes}
                maxLength={group ? 2_000_000 : 31_744}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
              />
              <Pressable
                accessibilityRole="button"
                disabled={busy || !codes.trim()}
                onPress={() => exchange("verify")}
              >
                <Text style={label}>
                  {group
                    ? "Verify private Den"
                    : "Verify and replace receiving devices"}
                </Text>
              </Pressable>
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={busy || group?.active === false}
            onPress={() => exchange("read")}
          >
            <Text style={label}>Refresh private messages</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={busy || group?.active === false}
            onPress={() => exchange({ saved: true })}
          >
            <Text style={label}>
              {savedPage ? "Latest saved messages" : "Read saved text"}
            </Text>
          </Pressable>
          {savedPage ? (
            <View style={{ gap: 8 }}>
              <Text style={label}>
                Read only · Refresh private messages to resume delivery.
              </Text>
              {savedPage.before ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() =>
                    exchange({ saved: true, before: savedPage.before })
                  }
                >
                  <Text style={label}>Read older messages</Text>
                </Pressable>
              ) : null}
              {savedPage.lines.length === 0 ? (
                <Text style={label}>No saved messages.</Text>
              ) : null}
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => {
                  setSavedPage(undefined);
                  setQuery("");
                  setResults(undefined);
                }}
              >
                <Text style={label}>Close saved text</Text>
              </Pressable>
            </View>
          ) : null}
          <PrivateArchiveTransfer
            key={JSON.stringify([actor, state.device, room, archive?.id])}
            previousGroup={archive?.id}
            client={secureMessaging}
            actor={actor}
            device={state.device}
            room={room}
            disabled={busy}
            onExport={
              archive
                ? (recipient) => exchange({ archiveId: archive.id, recipient })
                : activeExport
            }
          />
          {transcript?.lines.length && !archive ? (
            <View style={{ gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => setShowCleanup(!showCleanup)}
              >
                <Text style={label}>
                  {showCleanup ? "Cancel removal" : "Manage relay copies"}
                </Text>
              </Pressable>
              {showCleanup ? (
                <View style={{ gap: 8 }}>
                  <Text style={{ color: theme.dividerText }}>
                    Permanently remove encrypted messages delivered to this
                    device through the last saved message in this conversation.
                    Your local history, other devices’ copies and file expiry
                    dates stay unchanged. Delivery records remain.
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => exchange("clearDelivered")}
                  >
                    <Text style={label}>Clear delivered copies</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}
          {transcript && !archive ? (
            <View style={{ gap: 10 }}>
              {delivery?.version || privateOnly ? (
                <Text style={{ color: theme.dividerText }}>
                  Private delivery only. Earlier history stays readable.
                </Text>
              ) : (
                <>
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => exchange({ consent: "status" })}
                  >
                    <Text style={label}>
                      {delivery ? "Refresh approvals" : "Check delivery mode"}
                    </Text>
                  </Pressable>
                  {delivery ? (
                    <>
                      <Text style={{ color: theme.dividerText }}>
                        {delivery.approved} of {delivery.required} approved.
                        Each approval lasts five minutes. Once everyone agrees,
                        this chat permanently switches to private delivery.
                        Earlier history stays readable. Older clients can no
                        longer send. Auto-delete and incognito will be
                        unavailable.
                      </Text>
                      {delivery.mine ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={() => exchange({ consent: "withdraw" })}
                        >
                          <Text style={label}>Withdraw approval</Text>
                        </Pressable>
                      ) : null}
                      {!delivery.mine && confirmDelivery ? (
                        <>
                          <Pressable
                            accessibilityRole="button"
                            disabled={busy}
                            onPress={() => exchange({ consent: "approve" })}
                          >
                            <Text style={label}>Confirm permanent switch</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            disabled={busy}
                            onPress={() => setConfirmDelivery(false)}
                          >
                            <Text style={label}>Cancel</Text>
                          </Pressable>
                        </>
                      ) : null}
                      {!delivery.mine && !confirmDelivery && (
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={() => setConfirmDelivery(true)}
                        >
                          <Text style={label}>Allow private delivery only</Text>
                        </Pressable>
                      )}
                    </>
                  ) : null}
                </>
              )}
            </View>
          ) : null}
          {visiblePage && !archive ? (
            <View style={{ gap: 10 }}>
              <Text style={{ color: theme.dividerText }}>
                {results
                  ? "Matching private messages on this device"
                  : pageLabel}
              </Text>
              <TextInput
                accessibilityLabel="Search private messages on this device"
                placeholder="Search saved text on this device"
                placeholderTextColor={theme.dividerText}
                style={label}
                value={query}
                onChangeText={(text) => {
                  setResults(undefined);
                  setQuery(text);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={512}
                editable={!busy}
              />
              <Pressable
                accessibilityRole="button"
                disabled={busy || !query.trim()}
                onPress={() => exchange("search")}
              >
                <Text style={label}>Search this device</Text>
              </Pressable>
              {results && results.lines.length === 0 ? (
                <Text style={label}>No matches on this device</Text>
              ) : null}
              {(results?.lines ?? visiblePage.lines).map((line) => (
                <View key={line.sequence} style={{ gap: 6 }}>
                  <Text style={label}>
                    {messageSender(line.sender, actor, !!group)} · {line.text}
                    {line.hasAttachment && !line.attachment
                      ? " (open attachment on web)"
                      : ""}
                  </Text>
                  {line.attachment && !savedPage ? (
                    <View style={{ gap: 6 }}>
                      <Text style={{ color: theme.dividerText }}>
                        Saving creates a decrypted copy in your chosen folder.
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => exchange({ line, part: "file" })}
                      >
                        <Text style={label}>Save {line.attachment.name}</Text>
                      </Pressable>
                      {line.attachment.sizes.thumbnail ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={() => exchange({ line, part: "thumbnail" })}
                        >
                          <Text style={label}>Save image preview</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ))}
              {results?.before ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => exchange("older")}
                >
                  <Text style={label}>Older matches</Text>
                </Pressable>
              ) : null}
              {transcript ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={file ? () => setFile(undefined) : chooseFile}
                  >
                    <Text style={label}>
                      {file ? `Remove ${file.name}` : "Attach a private file"}
                    </Text>
                  </Pressable>
                  <TextInput
                    accessibilityLabel="Private message"
                    placeholder="Private message"
                    placeholderTextColor={theme.dividerText}
                    style={label}
                    value={draft}
                    onChangeText={setDraft}
                    multiline
                    autoCorrect={false}
                    maxLength={16_384}
                    editable={!busy}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={
                      busy || transcript.more || (!file && !draft.trim())
                    }
                    onPress={() => exchange("send")}
                  >
                    <Text style={label}>Send private message</Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={label}>
          {notice}
        </Text>
      ) : null}
    </View>
  );
}
