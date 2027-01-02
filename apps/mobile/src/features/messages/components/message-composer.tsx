import {
  MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES,
  maxMessageAttachmentBytes,
  messageAttachmentKind,
  messageAttachmentMimeType,
} from "@asm/media";
// The message composer: text, reply and edit context, attachments, and send.
//
// Ported from apps/web/src/components/messages/message-composer.tsx, with the
// send path rewritten around the native uploader.
//
// THE SEND PATH IS WHERE THE PORT HAD TO DIVERGE MOST. On web the sender picks a
// File and the bytes ride in the fetch. Here the bytes never enter the JS heap:
// `pickPhotosAndVideos` returns file:// URIs and `uploadMedia` PUTs them with the
// native upload task, so a 12MP photo is not base64-encoded into a string on the
// way to the server.
//
// WHY EVERY ATTACHMENT MUST BE READY BEFORE ANY IS SENT: the serving route gates on
// READY, so a message that went out early would hand the peer a broken image. It
// also means one slow photo does not send the rest out of order, and the ratchet
// chain stays in step with what the peer can actually read.
import { randomUUID } from "expo-crypto";
import {
  FileText,
  ArrowUp,
  Check,
  ImagePlus,
  Plus,
  Pencil,
  Smile,
  X,
} from "lucide-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TextInputInstance } from "react-native";
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore } from "zustand";

import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { btnGray, premiumInput } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import {
  downloadGif,
  pickMessageFiles,
  pickPhotosAndVideos,
} from "@/features/composer/lib/pick-media";
import type { PickedMedia } from "@/features/media-upload/state/attachment-store";
import {
  discardMessageMedia,
  linkMessageMedia,
} from "@/features/messages/lib/client";
import {
  beginSend,
  canStartSend,
  failSend,
  idleSendState,
} from "@/features/messages/lib/composer-send-state";
import type { ComposerSendState } from "@/features/messages/lib/composer-send-state";
import type { MessagePayload } from "@/features/messages/lib/crypto";
import { deliverMessages } from "@/features/messages/lib/deliver-messages";
import { uploadStagedAttachments } from "@/features/messages/lib/message-attachment-upload";
import type { StagedAttachment } from "@/features/messages/lib/message-attachment-upload";
import {
  panel3d,
  surface3d,
  sendButton,
} from "@/features/messages/lib/message-recipes";
import { useMessagesForeground } from "@/features/messages/state/use-messages-foreground";
import { useProfileMediaCropper } from "@/features/profile/components/profile-media-cropper";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { readDraft, saveDraft } from "../state/draft-storage";
import {
  createMessageSubmissions,
  discardSubmission,
  messageSubmissions,
  settleSubmission,
  startSubmission,
  submissionScope,
} from "../state/message-submissions";
import type { OutgoingDraft } from "../state/message-submissions";
import { useMessageTextDraft } from "../state/message-text-draft";
import { useSharedPostDraft } from "../state/shared-post-draft";
import { ChatTabs } from "./chat-settings";
import { ComposerToolButton } from "./composer-tool-button";
import { MessageExpressionKeyboard } from "./message-expression-keyboard";
import { MessagePostPreview } from "./message-post-preview";
import { StagedVideo } from "./staged-video";

// The payload validator caps an album at 10, so the picker does too.
const MAX_MESSAGE_ATTACHMENTS = 10;
// Web's typing heartbeat. Matching it keeps an indicator from flickering on one
// client and sticking on the other.
const TYPING_HEARTBEAT_MS = 3000;

export interface ComposerTarget {
  id: string;
  senderId: string;
  text: string;
}

export const MessageComposer = memo(
  ({
    stickersEnabled,
    conversationId,
    incognitoSessionId,
    disabled,
    editing,
    onCancelEdit,
    onCancelReply,
    onSend,
    onSaveEdit,
    onTyping,
    replyTo,
    peerName,
  }: {
    conversationId: string;
    stickersEnabled: boolean;
    incognitoSessionId?: string;
    disabled?: boolean;
    editing: ComposerTarget | null;
    onCancelEdit: () => void;
    onCancelReply: () => void;
    onSend: (payload: MessagePayload, messageId?: string) => Promise<void>;
    onSaveEdit?: (text: string) => Promise<void>;
    onTyping: () => void;
    replyTo: ComposerTarget | null;
    peerName: string;
  }) => {
    const { isDark, theme } = useAppTheme();
    const insets = useSafeAreaInsets();
    const fieldRef = useRef<TextInputInstance>(null);
    useEffect(() => {
      if (replyTo?.id) {
        fieldRef.current?.focus();
      }
    }, [replyTo?.id]);
    const [keyboardVisible, setKeyboardVisible] = useState(
      Keyboard.isVisible()
    );
    const [activeTool, setActiveTool] = useState<
      "attach" | "emoji" | "gifs" | "stickers" | null
    >(null);
    const [focused, setFocused] = useState(false);
    const [selection, setSelection] = useState({ end: 0, start: 0 });
    const expressionKeyboardOpen = Boolean(
      activeTool && activeTool !== "attach"
    );
    useEffect(() => {
      if (!activeTool) {
        return;
      }
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        setActiveTool(null);
        return true;
      });
      return () => back.remove();
    }, [activeTool]);
    useEffect(() => {
      const show = Keyboard.addListener("keyboardDidShow", () =>
        setKeyboardVisible(true)
      );
      const hide = Keyboard.addListener("keyboardDidHide", () =>
        setKeyboardVisible(false)
      );
      return () => {
        show.remove();
        hide.remove();
      };
    }, []);
    const incognito = Boolean(incognitoSessionId);
    const input = premiumInput(incognito || isDark, focused);
    const tray = surface3d(incognito || isDark);
    const toolButton = btnGray(incognito || isDark);
    const button = sendButton(incognito ? true : isDark);
    // The draft the user is typing, and the text the field shows. They differ only
    // while an edit is being loaded, which is why this is not a plain `useState`.
    // What the user has typed this session, keyed by nothing: it survives a cancel so
    // cancelling an edit restores what they had before it.
    const { user } = useSessionContext();
    const draftKey = `${user?.id ?? ""}:${conversationId}`;
    const submissionKey = `${submissionScope(getApiBaseUrl(), user?.id ?? "")}${conversationId}:${incognitoSessionId ?? ""}`;
    const privateSubmissions = useMemo(() => createMessageSubmissions(), []);
    const submissions =
      incognitoSessionId || !user?.id ? privateSubmissions : messageSubmissions;
    const submission = useStore(submissions, (state) =>
      state.entries.get(submissionKey)
    );
    const [draft, setDraft] = useState(() =>
      incognitoSessionId
        ? ""
        : (useMessageTextDraft.getState().drafts[draftKey] ??
          (user?.id ? readDraft(draftKey) : ""))
    );
    useEffect(() => {
      if (incognitoSessionId || !user?.id || editing) {
        return;
      }
      const persist = () =>
        saveDraft(
          draftKey,
          useMessageTextDraft.getState().drafts[draftKey] ?? draft
        );
      const timer = setTimeout(persist, 400);
      return () => clearTimeout(timer);
    }, [draftKey, draft, editing, incognitoSessionId, user?.id]);
    useEffect(() => {
      if (incognitoSessionId || !user?.id) {
        return;
      }
      return () => {
        const current = useMessageTextDraft.getState().drafts[draftKey];
        if (current !== undefined) {
          saveDraft(draftKey, current);
        }
      };
    }, [draftKey, incognitoSessionId, user?.id]);
    const sharedPostId = useSharedPostDraft((state) =>
      incognitoSessionId ? undefined : state.drafts[conversationId]
    );
    const { crop, cropper } = useProfileMediaCropper();
    const [attachments, setAttachments] = useState<StagedAttachment[]>([]);
    // Explicit send state (see lib/composer-send-state.ts): a send starts only
    // from idle or failed, and a failure keeps its error so the send stays
    // retryable instead of collapsing back to idle.
    const [sendState, setSendState] =
      useState<ComposerSendState>(idleSendState);
    // Synchronous in-flight guard. State commits on the next render, so two rapid
    // taps would both read `idle` from the closure; the ref flips in the same
    // tick as the first tap and the second tap no-ops.
    const sendFlight = useRef<string | null>(null);
    const viewOnceMode = attachments.some((attachment) => attachment.viewOnce);
    const typingSent = useRef(false);
    const lastTypedAt = useRef(0);
    const foreground = useMessagesForeground();
    const typingTimer = useRef<ReturnType<typeof setInterval> | null>(null);
    const aborts = useRef(new Map<string, AbortController>());
    const composerMounted = useRef(true);
    const discardBaseRef = useRef<{
      apiBase: string;
      cookie?: string;
    } | null>(null);

    // The cookie is needed by the unmount sweep and by nothing else, so it is read
    // once on mount rather than threaded through every call site.
    useEffect(() => {
      void (async () => {
        const cookie = await authClient.getCookie().catch(() => null);
        discardBaseRef.current = {
          apiBase: getApiBaseUrl(),
          cookie: cookie ?? undefined,
        };
      })();
    }, []);

    // Every staged upload is aborted on unmount. The rows themselves are reclaimed by
    // the server's own abandoned-upload sweep for non-message media; message media
    // has no such sweep, so a discard is attempted for rows this send created.
    const attachmentsRef = useRef<StagedAttachment[]>([]);
    // Mirrored in an effect rather than during render: writing a ref while rendering
    // leaves it describing state the render may never commit.
    useEffect(() => {
      attachmentsRef.current = attachments;
    }, [attachments]);
    useEffect(() => {
      composerMounted.current = true;
      const uploadControllers = aborts.current;
      return () => {
        composerMounted.current = false;
        for (const controller of uploadControllers.values()) {
          controller.abort();
        }
        uploadControllers.clear();
        const privateEntries = new Map(privateSubmissions.getState().entries);
        const privateSubmission = privateEntries.get(submissionKey);
        privateEntries.delete(submissionKey);
        privateSubmissions.setState({ entries: privateEntries });
        const discardBase = discardBaseRef.current;
        if (!discardBase) {
          return;
        }
        for (const item of [
          ...attachmentsRef.current,
          ...(privateSubmission?.draft.attachments ?? []),
        ]) {
          if (item.mediaId && item.owned) {
            void discardMessageMedia(item.mediaId, discardBase);
          }
        }
      };
    }, [privateSubmissions, submissionKey]);

    // While an edit is active and the user has not typed anything into it, the field
    // shows the message being edited. Derived during render rather than seeded by an
    // effect, which is what the react/set-state-in-effect rule is asking for.
    const fieldValue = editing && draft.length === 0 ? editing.text : draft;

    const isUploading = attachments.some((item) => item.progress !== null);
    const canSend =
      !disabled &&
      canStartSend(sendState) &&
      !submission &&
      !isUploading &&
      (!viewOnceMode || attachments.length > 0) &&
      (fieldValue.trim().length > 0 ||
        attachments.length > 0 ||
        Boolean(sharedPostId)) &&
      attachments.every((item) => item.error === null && item.mediaId !== null);

    const stopTyping = useCallback(() => {
      if (typingTimer.current) {
        clearInterval(typingTimer.current);
        typingTimer.current = null;
      }
      typingSent.current = false;
    }, []);

    useEffect(() => stopTyping, [stopTyping]);
    useEffect(() => {
      if (!foreground) {
        stopTyping();
      }
    }, [foreground, stopTyping]);

    const noteTyping = useCallback(() => {
      lastTypedAt.current = Date.now();
      if (typingSent.current) {
        return;
      }
      typingSent.current = true;
      onTyping();
      typingTimer.current = setInterval(() => {
        if (Date.now() - lastTypedAt.current > 4000) {
          stopTyping();
          return;
        }
        onTyping();
      }, TYPING_HEARTBEAT_MS);
    }, [onTyping, stopTyping]);

    const update = useCallback(
      (id: string, patch: Partial<StagedAttachment>) => {
        setAttachments((current) =>
          current.map((item) => (item.id === id ? { ...item, ...patch } : item))
        );
      },
      []
    );

    const insertEmoji = useCallback(
      (emoji: string) => {
        const start = Math.min(selection.start, fieldValue.length);
        const end = Math.min(Math.max(start, selection.end), fieldValue.length);
        const next = `${fieldValue.slice(0, start)}${emoji}${fieldValue.slice(end)}`;
        const caret = start + emoji.length;
        setDraft(next);
        setSelection({ end: caret, start: caret });
        if (!incognitoSessionId) {
          if (next) {
            useMessageTextDraft.getState().save(draftKey, next);
          } else {
            useMessageTextDraft.getState().clear(draftKey);
            saveDraft(draftKey, "");
          }
        }
        if (next.trim().length > 0) {
          noteTyping();
        }
      },
      [draftKey, fieldValue, incognitoSessionId, noteTyping, selection]
    );

    const handleGifSelect = useCallback(
      async (gif: Parameters<typeof downloadGif>[0]) => {
        setActiveTool(null);
        try {
          const file = await downloadGif(gif);
          if (attachmentsRef.current.length >= MAX_MESSAGE_ATTACHMENTS) {
            return;
          }
          const staged: StagedAttachment = {
            error: null,
            file,
            id: `${file.uri}-${Date.now()}`,
            mediaId: null,
            owned: false,
            progress: 0,
          };
          setAttachments((current) => [...current, staged]);
          await uploadStagedAttachments([staged], {
            aborts,
            conversationId,
            incognitoSessionId,
            onPatch: update,
          });
        } catch {
          toast({
            description: "Please try again.",
            title: "Couldn't add GIF",
            variant: "destructive",
          });
        }
      },
      [conversationId, incognitoSessionId, update]
    );

    const handleStickerSend = useCallback(
      async (payload: MessagePayload) => {
        await onSend({
          ...payload,
          replyToId: replyTo?.id,
          replyToSenderId: replyTo?.senderId,
        });
        onCancelReply();
      },
      [onCancelReply, onSend, replyTo?.id, replyTo?.senderId]
    );

    const editAttachment = useCallback(
      async (item: StagedAttachment) => {
        Keyboard.dismiss();
        try {
          const result = await crop(
            { purpose: "message", source: item.file },
            "post",
            {
              canViewOnce:
                attachmentsRef.current.length === 1 &&
                !fieldValue.trim() &&
                !sharedPostId,
              viewOnce: item.viewOnce ?? false,
            }
          );
          if (
            !composerMounted.current ||
            !result ||
            !attachmentsRef.current.some((entry) => entry.id === item.id)
          ) {
            return false;
          }
          const previous = attachmentsRef.current.find(
            (entry) => entry.id === item.id
          );
          const staged: StagedAttachment = {
            error: null,
            file: { ...result.source, size: result.source.size ?? 0 },
            id: `${item.id}-edit-${result.source.uri}`,
            mediaId: null,
            owned: false,
            progress: 0,
            viewOnce: result.viewOnce ?? false,
          };
          aborts.current.get(item.id)?.abort();
          aborts.current.delete(item.id);
          attachmentsRef.current = attachmentsRef.current.map((entry) =>
            entry.id === item.id ? staged : entry
          );
          setAttachments(attachmentsRef.current);
          await uploadStagedAttachments([staged], {
            aborts,
            conversationId,
            incognitoSessionId,
            onPatch: update,
          });
          if (previous?.mediaId && previous.owned) {
            void discardMessageMedia(previous.mediaId, {
              apiBase: getApiBaseUrl(),
              baseFetch: fetch,
            });
          }
          return true;
        } catch (error) {
          toast({
            description:
              error instanceof Error ? error.message : "Try another image",
            title: "Couldn't edit image",
            variant: "destructive",
          });
          return false;
        }
      },
      [
        crop,
        fieldValue,
        sharedPostId,
        conversationId,
        incognitoSessionId,
        update,
      ]
    );

    const stagePickedFiles = useCallback(
      async (picked: PickedMedia[], viewOnce = false) => {
        if (!composerMounted.current) {
          return;
        }
        if (!viewOnce && attachmentsRef.current.some((item) => item.viewOnce)) {
          return;
        }
        if (
          viewOnce &&
          (attachmentsRef.current.length > 0 ||
            picked.length !== 1 ||
            !["image/jpeg", "image/png", "image/webp", "image/avif"].includes(
              picked[0]?.mimeType.toLowerCase() ?? ""
            ))
        ) {
          toast({
            description: "Choose one JPEG, PNG, WebP, or AVIF photo.",
            title: "View once photo",
            variant: "destructive",
          });
          return;
        }
        let totalBytes = attachmentsRef.current.reduce(
          (total, item) => total + item.file.size,
          0
        );
        const accepted: PickedMedia[] = [];
        let rejected = 0;
        let tooLarge = 0;
        for (const candidate of picked) {
          const mimeType = messageAttachmentMimeType(
            candidate.mimeType,
            candidate.name
          );
          const { size } = candidate;
          const typeLimit = maxMessageAttachmentBytes(mimeType);
          if (!messageAttachmentKind(mimeType)) {
            rejected += 1;
            continue;
          }
          if (
            size <= 0 ||
            size > typeLimit ||
            totalBytes + size > MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES
          ) {
            tooLarge += 1;
            continue;
          }
          totalBytes += size;
          accepted.push({ ...candidate, mimeType, size });
        }
        if (rejected > 0) {
          toast({
            description: "Choose photos, videos, audio, PDF, or Office files.",
            title: "Unsupported file",
            variant: "destructive",
          });
        }
        if (tooLarge > 0) {
          toast({
            description: "One or more files exceed the message size limit.",
            title: "Attachment too large",
            variant: "destructive",
          });
        }
        const available = Math.max(
          0,
          MAX_MESSAGE_ATTACHMENTS - attachmentsRef.current.length
        );
        if (accepted.length > available) {
          toast({
            description: `You can send up to ${MAX_MESSAGE_ATTACHMENTS} attachments at a time.`,
            title: "Attachment limit",
            variant: "destructive",
          });
        }
        const staged = accepted.slice(0, available).map((file, index) => ({
          error: null as string | null,
          file,
          id: `${file.uri}-${index}-${attachmentsRef.current.length}`,
          mediaId: null as string | null,
          owned: false,
          progress: 0 as number | null,
          viewOnce,
        }));
        if (staged.length === 0) {
          return;
        }
        attachmentsRef.current = [...attachmentsRef.current, ...staged];
        setAttachments(attachmentsRef.current);
        if (
          picked.length === 1 &&
          staged.length === 1 &&
          attachmentsRef.current.length === 1 &&
          messageAttachmentKind(staged[0].file.mimeType) === "image"
        ) {
          const edited = await editAttachment(staged[0]);
          if (
            edited ||
            !composerMounted.current ||
            !attachmentsRef.current.some((entry) => entry.id === staged[0].id)
          ) {
            return;
          }
        }
        await uploadStagedAttachments(staged, {
          aborts,
          conversationId,
          incognitoSessionId,
          onPatch: update,
        });
      },
      [conversationId, incognitoSessionId, update, editAttachment]
    );

    const choosePhotosAndVideos = useCallback(() => {
      setActiveTool(null);
      if (viewOnceMode) {
        return;
      }
      const remaining = MAX_MESSAGE_ATTACHMENTS - attachmentsRef.current.length;
      if (remaining <= 0) {
        return;
      }
      runMessageAttachmentPicker(
        () => pickPhotosAndVideos({ remaining }),
        stagePickedFiles,
        "Couldn't open photos"
      );
    }, [stagePickedFiles, viewOnceMode]);

    const chooseFiles = useCallback(() => {
      setActiveTool(null);
      if (viewOnceMode) {
        return;
      }
      const remaining = MAX_MESSAGE_ATTACHMENTS - attachmentsRef.current.length;
      if (remaining <= 0) {
        return;
      }
      runMessageAttachmentPicker(
        () => pickMessageFiles(remaining),
        stagePickedFiles,
        "Couldn't open files"
      );
    }, [stagePickedFiles, viewOnceMode]);

    const attach = useCallback(() => {
      Keyboard.dismiss();
      setActiveTool((current) => (current === "attach" ? null : "attach"));
    }, []);

    const remove = useCallback((id: string) => {
      aborts.current.get(id)?.abort();
      aborts.current.delete(id);
      setAttachments((current) => {
        const target = current.find((item) => item.id === id);
        if (target?.mediaId && target.owned) {
          void discardMessageMedia(target.mediaId, {
            apiBase: getApiBaseUrl(),
            baseFetch: fetch,
          });
        }
        return current.filter((item) => item.id !== id);
      });
    }, []);

    function handleSend(retry = false) {
      const pending = submissions.getState().entries.get(submissionKey);
      if (disabled || sendFlight.current) {
        return;
      }
      if (pending ? !retry || pending.status !== "failed" : !canSend) {
        return;
      }
      // The flight ref is the double-tap guard; the union is the state machine.
      // Both must agree before a send starts.
      // An edit rewrites the targeted message in place instead of sending a new
      // one. The same state machine guards it: a failure keeps the draft and the
      // failed state so the user can retry.
      if (!pending && editing && onSaveEdit) {
        const clientId = randomUUID();
        const next = beginSend(sendState, clientId);
        sendFlight.current = clientId;
        setSendState(next);
        const text = fieldValue.trim();
        void (async () => {
          try {
            await onSaveEdit(text);
            if (sendFlight.current !== clientId) {
              return;
            }
            sendFlight.current = null;
            setSendState(idleSendState());
            if (!incognitoSessionId) {
              useMessageTextDraft.getState().clear(draftKey);
              saveDraft(draftKey, "");
            }
            setDraft("");
            onCancelEdit();
            stopTyping();
          } catch (error) {
            if (sendFlight.current !== clientId) {
              return;
            }
            sendFlight.current = null;
            const message =
              error instanceof Error ? error.message : "Couldn't save edit";
            toast({
              description: message,
              title: "Edit not saved",
              variant: "destructive",
            });
            setSendState(failSend(clientId, message));
          }
        })();
        return;
      }
      const outgoing = startSubmission(
        submissions,
        submissionKey,
        pending
          ? undefined
          : {
              attachments,
              caption: fieldValue.trim(),
              postId: sharedPostId,
              replyTo,
            },
        randomUUID
      );
      if (!outgoing) {
        return;
      }
      if (!pending) {
        setDraft("");
        setSelection({ start: 0, end: 0 });
        setAttachments([]);
        setSendState(idleSendState());
        if (!incognitoSessionId) {
          useMessageTextDraft.getState().clear(draftKey);
          saveDraft(draftKey, "");
          useSharedPostDraft.getState().clear(conversationId);
        }
        onCancelReply();
        stopTyping();
      }
      void runSend({
        ...outgoing.draft,
        onFailure: () =>
          settleSubmission(submissions, submissionKey, outgoing, true),
        onSuccess: () =>
          settleSubmission(submissions, submissionKey, outgoing, false),
        send: (payload) => outgoing.delivery.deliver(payload, onSend),
      });
    }

    const discardFailedSend = () => {
      if (sendFlight.current) {
        return;
      }
      const pending = discardSubmission(submissions, submissionKey);
      setSendState(idleSendState());
      for (const item of pending?.attachments ?? []) {
        if (item.mediaId && item.owned) {
          void discardMessageMedia(item.mediaId, {
            apiBase: getApiBaseUrl(),
            baseFetch: fetch,
          });
        }
      }
    };

    const atCapacity = attachments.length >= MAX_MESSAGE_ATTACHMENTS;
    const attachDisabled = Boolean(
      disabled || atCapacity || sharedPostId || viewOnceMode || editing
    );
    const expressionsDisabled = Boolean(disabled || viewOnceMode || editing);
    const tools = [
      { key: "attach", label: "Attach", disabled: attachDisabled },
      { key: "emoji", label: "Emoji", disabled: expressionsDisabled },
      {
        key: "gifs",
        label: "GIFs",
        disabled: expressionsDisabled || atCapacity,
      },
      ...(stickersEnabled
        ? [
            {
              key: "stickers",
              label: "Stickers",
              disabled: expressionsDisabled,
            } as const,
          ]
        : []),
    ] as const;
    const SendIcon = editing ? Check : ArrowUp;

    return (
      <View
        style={[
          styles.root,
          {
            backgroundColor: incognito ? "#09090b" : undefined,
            borderTopColor: incognito ? "#3f3f46" : theme.dividerLine,
            paddingBottom: 10 + (keyboardVisible ? 0 : insets.bottom),
          },
        ]}
      >
        {cropper}
        {sharedPostId ? (
          <View
            style={{
              alignSelf: "flex-start",
              marginBottom: 8,
              maxWidth: 320,
              width: "100%",
            }}
          >
            <MessagePostPreview postId={sharedPostId} />
            <View style={{ position: "absolute", right: 8, top: 8 }}>
              <IconButton3D
                accessibilityLabel="Remove shared post"
                icon={X}
                size={28}
                onPress={() =>
                  useSharedPostDraft.getState().clear(conversationId)
                }
              />
            </View>
          </View>
        ) : null}
        {editing ? (
          <ContextBar
            label="Editing message"
            onDismiss={onCancelEdit}
            text={editing.text}
          />
        ) : null}
        {replyTo && !editing ? (
          <ContextBar
            label="Replying to"
            onDismiss={onCancelReply}
            text={replyTo.text}
          />
        ) : null}
        <View
          style={
            activeTool
              ? {
                  padding: 6,
                  borderRadius: 26,
                  backgroundColor: tray.background,
                  borderWidth: 1,
                  borderColor: tray.border,
                  boxShadow: tray.shadows,
                }
              : undefined
          }
        >
          {activeTool && (
            <View
              style={{
                paddingHorizontal: 4,
                paddingTop: 4,
                paddingBottom: 8,
                marginBottom: 6,
                gap: 8,
                borderBottomWidth: 1,
                borderBottomColor: theme.dividerLine,
              }}
            >
              <View className="flex-row items-center gap-2">
                <View className="min-w-0 flex-1">
                  <ChatTabs
                    compact
                    options={tools}
                    value={activeTool}
                    onChange={setActiveTool}
                  />
                </View>
                <IconButton3D
                  accessibilityLabel="Close message tools"
                  icon={X}
                  size={36}
                  onPress={() => setActiveTool(null)}
                />
              </View>
              {activeTool === "attach" ? (
                <View className="flex-row gap-2">
                  {[
                    {
                      label: "Photos & videos",
                      icon: ImagePlus,
                      media: true,
                    },
                    { label: "Files", icon: FileText, media: false },
                  ].map(({ label, icon: Icon, media }) => (
                    <Pressable
                      key={label}
                      accessibilityRole="button"
                      disabled={attachDisabled}
                      onPress={() => {
                        if (media) {
                          choosePhotosAndVideos();
                        } else {
                          chooseFiles();
                        }
                      }}
                      className="min-w-0 flex-1"
                    >
                      {({ pressed }) => {
                        const recipe = pressed
                          ? toolButton.pressed
                          : toolButton.resting;
                        return (
                          <Gradient3D
                            radius={16}
                            colors={recipe.colors}
                            shadows={recipe.shadows}
                            style={{
                              minHeight: 62,
                              flexDirection: "row",
                              gap: 8,
                              paddingHorizontal: 4,
                              opacity: attachDisabled ? 0.5 : 1,
                            }}
                          >
                            <View
                              className="size-8 items-center justify-center rounded-xl"
                              style={{
                                backgroundColor: media
                                  ? "rgba(246,107,21,0.12)"
                                  : "rgba(124,92,255,0.12)",
                                borderWidth: 1,
                                borderColor: media
                                  ? "rgba(246,107,21,0.22)"
                                  : "rgba(124,92,255,0.22)",
                              }}
                            >
                              <Icon
                                size={17}
                                color={media ? "#f66b15" : "#8861ed"}
                              />
                            </View>
                            <Text
                              style={{
                                color: theme.inputText,
                                fontFamily: "SofiaProMed",
                                fontSize: 12,
                                flexShrink: 1,
                              }}
                            >
                              {label}
                            </Text>
                          </Gradient3D>
                        );
                      }}
                    </Pressable>
                  ))}
                </View>
              ) : (
                <MessageExpressionKeyboard
                  canCreate={!incognito && !editing}
                  conversationId={conversationId}
                  disabled={
                    Boolean(disabled) || Boolean(editing) || viewOnceMode
                  }
                  incognitoSessionId={incognitoSessionId}
                  onEmoji={insertEmoji}
                  onGifSelect={handleGifSelect}
                  onSendSticker={handleStickerSend}
                  onTabChange={setActiveTool}
                  stickersEnabled={stickersEnabled}
                  tab={activeTool}
                  embedded
                />
              )}
            </View>
          )}
          {attachments.length > 0 ? (
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.strip}
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0, height: 84 }}
            >
              {attachments.map((item) => (
                <AttachmentTile
                  attachment={item}
                  key={item.id}
                  onRemove={() => remove(item.id)}
                  onEdit={() => {
                    void editAttachment(item);
                  }}
                />
              ))}
            </ScrollView>
          ) : null}
          {submission?.status === "failed" || sendState.kind === "failed" ? (
            <View style={styles.retryRow}>
              <Pressable
                accessibilityLabel="Retry sending message"
                accessibilityRole="button"
                disabled={disabled}
                onPress={() => handleSend(true)}
              >
                <Text style={styles.retryText}>
                  Couldn&apos;t send. Tap to try again.
                </Text>
              </Pressable>
              <Pressable
                accessibilityLabel="Dismiss failed send"
                accessibilityRole="button"
                hitSlop={8}
                onPress={discardFailedSend}
              >
                <X color="#ff3b30" size={16} />
              </Pressable>
            </View>
          ) : null}
          <View
            style={[
              styles.field,
              {
                backgroundColor: input.background,
                borderRadius: activeTool ? 20 : 26,
                boxShadow: input.shadows,
              },
            ]}
          >
            <ComposerToolButton
              label="Add attachment"
              icon={Plus}
              active={activeTool === "attach"}
              disabled={attachDisabled}
              onPress={attach}
            />
            <ComposerToolButton
              label="Open emoji, GIF, and sticker keyboard"
              icon={Smile}
              active={expressionKeyboardOpen}
              disabled={expressionsDisabled}
              onPress={() => {
                Keyboard.dismiss();
                setActiveTool(expressionKeyboardOpen ? null : "emoji");
              }}
            />
            <TextInput
              ref={fieldRef}
              accessibilityLabel="Message"
              editable={!disabled && !viewOnceMode}
              multiline
              onFocus={() => {
                setFocused(true);
                setActiveTool(null);
              }}
              onBlur={() => setFocused(false)}
              underlineColorAndroid="transparent"
              selectionColor="#f66b15"
              onChangeText={(value) => {
                setDraft(value);
                if (!incognitoSessionId) {
                  if (value) {
                    useMessageTextDraft.getState().save(draftKey, value);
                  } else {
                    useMessageTextDraft.getState().clear(draftKey);
                    saveDraft(draftKey, "");
                  }
                }
                if (value.trim().length > 0) {
                  noteTyping();
                } else {
                  stopTyping();
                }
              }}
              onSelectionChange={(event) =>
                setSelection(event.nativeEvent.selection)
              }
              placeholder={(() => {
                if (viewOnceMode) {
                  return "View once photo";
                }
                if (incognitoSessionId) {
                  return "Message in incognito…";
                }
                if (editing) {
                  return "Edit message…";
                }
                return `Message${peerName ? ` ${peerName}` : ""}…`;
              })()}
              placeholderTextColor={input.placeholder}
              style={[styles.fieldInput, { color: input.text }]}
              selection={selection}
              value={fieldValue}
            />
            <Pressable
              accessibilityLabel={editing ? "Save edit" : "Send message"}
              accessibilityRole="button"
              disabled={!canSend}
              hitSlop={8}
              onPress={() => handleSend()}
              style={styles.sendWrap}
            >
              {({ pressed }) => (
                <Gradient3D
                  colors={
                    pressed ? button.pressedGradient : button.restingGradient
                  }
                  radius={9999}
                  shadows={button.shadows}
                  style={[styles.send, !canSend && styles.sendDisabled]}
                >
                  {submission?.status === "sending" ||
                  sendState.kind === "sending" ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <SendIcon color="#fff" size={16} strokeWidth={2.4} />
                  )}
                </Gradient3D>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    );
  }
);

MessageComposer.displayName = "MessageComposer";

function runMessageAttachmentPicker(
  pick: () => Promise<PickedMedia[]>,
  stage: (files: PickedMedia[]) => Promise<void>,
  title: string
): void {
  void (async () => {
    try {
      await stage(await pick());
    } catch {
      toast({
        description: "Please try again.",
        title,
        variant: "destructive",
      });
    }
  })();
}

/**
 * Drives one send and reports back through callbacks.
 *
 * Module scope because React Compiler rejects promise chaining inside a component:
 * the three setters a successful send needs cannot be expressed as an `await`
 * chain here without the compiler refusing to lower it.
 */
async function runSend(
  input: OutgoingDraft & {
    onFailure: (message: string) => void;
    onSuccess: () => void;
    send: (payload: MessagePayload) => Promise<void>;
  }
): Promise<void> {
  const delivery = deliverMessages({
    attachments: input.attachments,
    caption: input.caption,
    onSend: input.send,
    postId: input.postId,
    replyTo: input.replyTo,
  });
  try {
    await delivery;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Couldn't send message";
    toast({
      description: message,
      title: "Message not sent",
      variant: "destructive",
    });
    input.onFailure(message);
    return;
  }
  input.onSuccess();
}

/**
 * The sender's client is the only party that knows the media ids -- they live
 * inside the encrypted payload -- so it re-asserts the conversation link when it
 * renders its own media message. Rows created before that binding existed are
 * readable by the uploader but 404 for the peer, which is a one-sided message.
 */
export async function reclaimOwnMedia(
  mediaIds: string[],
  conversationId: string
): Promise<void> {
  for (const mediaId of mediaIds) {
    // oxlint-disable-next-line no-await-in-loop -- one rebind per image, and each is an independent best-effort request whose failure must not skip the rest
    await linkMessageMedia(mediaId, conversationId, {
      apiBase: getApiBaseUrl(),
      baseFetch: fetch,
    });
  }
}

// The edit / reply banner. A quiet surface, not a chip: it has to read as context
// for the field below it.
function ContextBar({
  label,
  onDismiss,
  text,
}: {
  label: string;
  onDismiss: () => void;
  text: string;
}) {
  const { isDark, theme } = useAppTheme();
  const panel = panel3d(isDark);
  return (
    <View
      style={[
        styles.contextBar,
        {
          backgroundColor: panel.background,
          borderColor: panel.border,
          boxShadow: panel.shadows,
        },
      ]}
    >
      <View style={styles.contextTextWrap}>
        <Text style={[styles.contextLabel, { color: theme.dividerText }]}>
          {label}
        </Text>
        <Text
          numberOfLines={1}
          style={[
            styles.contextText,
            { color: isDark ? "#e8e8e8" : "#202020" },
          ]}
        >
          {text}
        </Text>
      </View>
      <Pressable accessibilityLabel="Cancel" hitSlop={8} onPress={onDismiss}>
        <X color={theme.dividerText} size={16} />
      </Pressable>
    </View>
  );
}

// A staged attachment: the thumbnail, a progress bar while the bytes move, and an
// error overlay, because a silently dead tile tells the sender nothing.
function AttachmentTile({
  attachment,
  onRemove,
  onEdit,
}: {
  attachment: StagedAttachment;
  onRemove: () => void;
  onEdit: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const surface = surface3d(isDark);
  const isImage = attachment.file.mimeType.startsWith("image/");
  const isVideo = attachment.file.mimeType.startsWith("video/");
  let width = 208;
  if (isImage) {
    width = 72;
  } else if (isVideo) {
    width = 108;
  }
  return (
    <View
      style={[
        styles.tile,
        {
          borderColor: surface.border,
          boxShadow: surface.shadows,
          backgroundColor: surface.background,
          width,
        },
      ]}
    >
      <View className="flex-1 overflow-hidden rounded-xl">
        {isVideo ? (
          <StagedVideo
            key={attachment.file.uri}
            uri={attachment.file.uri}
            name={attachment.file.name}
            durationMs={attachment.file.durationMs}
          />
        ) : null}
        {isImage ? (
          <Image
            source={{ uri: attachment.file.uri }}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {!isImage && !isVideo ? (
          <View style={styles.fileTilePreview}>
            <FileText color={theme.dividerText} size={22} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={[styles.fileTileName, { color: theme.inputText }]}
              >
                {attachment.file.name}
              </Text>
              <Text
                style={{ color: theme.dividerText, fontSize: 11, marginTop: 3 }}
              >
                {attachment.file.size >= 1024 * 1024
                  ? `${(attachment.file.size / (1024 * 1024)).toFixed(1)} MB`
                  : `${Math.max(1, Math.round(attachment.file.size / 1024))} KB`}
              </Text>
            </View>
          </View>
        ) : null}
        {isImage ? (
          <View style={{ bottom: 4, left: 4, position: "absolute" }}>
            <IconButton3D
              accessibilityLabel={
                attachment.file.mimeType === "image/gif"
                  ? "Edit GIF"
                  : "Edit image"
              }
              icon={Pencil}
              size={28}
              onPress={onEdit}
            />
          </View>
        ) : null}
        {attachment.viewOnce ? (
          <View
            style={{
              backgroundColor: theme.cardBg,
              borderRadius: 10,
              bottom: 6,
              paddingHorizontal: 6,
              paddingVertical: 3,
              position: "absolute",
              right: 6,
            }}
          >
            <Text style={{ color: theme.inputText, fontSize: 10 }}>1×</Text>
          </View>
        ) : null}
        {attachment.progress === null ? null : (
          <View
            accessibilityRole="progressbar"
            accessibilityValue={{
              max: 100,
              now: Math.round(attachment.progress),
            }}
            style={styles.progressTrack}
          >
            <View
              style={[
                styles.progressFill,
                { width: `${attachment.progress}%` },
              ]}
            />
          </View>
        )}
        {attachment.error ? (
          <View style={styles.errorOverlay}>
            <Text style={styles.errorText}>{attachment.error}</Text>
          </View>
        ) : null}
      </View>
      <View className="absolute top-1 right-1">
        <IconButton3D
          icon={X}
          size={26}
          accessibilityLabel="Remove attachment"
          onPress={onRemove}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  contextBar: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    marginBottom: 8,
    marginHorizontal: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  contextLabel: {
    fontFamily: "SofiaProMed",
    fontSize: 11,
  },
  contextText: {
    fontFamily: "SofiaProReg",
    fontSize: 13,
  },
  contextTextWrap: {
    flex: 1,
  },
  errorOverlay: {
    alignItems: "center",
    backgroundColor: "#000000bb",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    paddingHorizontal: 4,
    position: "absolute",
    right: 0,
    top: 0,
  },
  errorText: {
    color: "#ffffff",
    fontFamily: "SofiaProReg",
    fontSize: 9,
    textAlign: "center",
  },
  field: { alignItems: "flex-end", padding: 6, flexDirection: "row" },
  fieldInput: {
    flex: 1,
    minWidth: 0,
    fontFamily: "SofiaProReg",
    fontSize: 16,
    lineHeight: 24,
    minHeight: 40,
    maxHeight: 136,
    marginHorizontal: 8,
    paddingHorizontal: 0,
    paddingVertical: 8,
    includeFontPadding: false,
    textAlignVertical: "center",
  },
  fileTileName: {
    color: "#76767b",
    fontFamily: "SofiaProReg",
    fontSize: 12,
    textAlign: "left",
  },
  fileTilePreview: {
    alignItems: "center",
    backgroundColor: "rgba(127,127,127,0.12)",
    flex: 1,
    flexDirection: "row",
    gap: 10,
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingRight: 28,
  },
  inputRow: {
    alignItems: "flex-end",
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 12,
  },
  progressFill: {
    backgroundColor: "#ff9500",
    height: "100%",
  },
  progressTrack: {
    backgroundColor: "#00000055",
    bottom: 0,
    height: 3,
    left: 0,
    position: "absolute",
    right: 0,
  },
  retryRow: {
    alignItems: "center",
    backgroundColor: "#ff3b3014",
    borderRadius: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
    marginHorizontal: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  retryText: {
    color: "#ff3b30",
    fontFamily: "SofiaProMed",
    fontSize: 13,
  },
  root: {
    borderTopWidth: 1,
    paddingBottom: 12,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  send: {
    alignItems: "center",
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  sendDisabled: {
    opacity: 0.5,
  },
  sendWrap: {
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  strip: {
    flexDirection: "row",
    gap: 8,
    paddingBottom: 8,
    paddingHorizontal: 12,
  },
  tile: { borderRadius: 16, borderWidth: 1, height: 72, padding: 3 },
});
