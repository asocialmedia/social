"use client";

import {
  defaultNetworkPreferences,
  networkPreferenceScope,
} from "@asm/protocols/discovery";
import type {
  NetworkPreferences,
  NetworkSettings,
} from "@asm/protocols/discovery";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useSyncExternalStore, useCallback } from "react";

import { useSession } from "@/lib/auth/session-context";
import { CARD_QUERY_POLICY } from "@/lib/cards/query-policy";
import { useToast } from "@/lib/gooey-toast";

const GUEST: NetworkSettings = {
  catalog: [],
  persona: {
    avoidedTopics: [],
    learnedInterests: [],
    relatedInterests: [],
    signalCount: 0,
  },
  preferences: defaultNetworkPreferences(),
  revision: 0,
};

async function readSettings({
  signal,
}: {
  signal: AbortSignal;
}): Promise<NetworkSettings> {
  const response = await fetch("/api/network/preferences", {
    cache: "no-store",
    credentials: "include",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) {
    throw new Error("Couldn't load network preferences");
  }
  return response.json();
}

interface Draft {
  preferences: NetworkPreferences | null;
  sequence: number;
  epoch: number;
}

export function useNetworkSettings(options: { optimistic?: boolean } = {}) {
  const { toast } = useToast();
  const { user } = useSession();
  const client = useQueryClient();
  const queryKey = ["network-settings", user?.id ?? "guest"];
  const query = useQuery({
    enabled: Boolean(user),
    queryFn: readSettings,
    queryKey,
    retry: 1,
    retryDelay: 500,
    ...CARD_QUERY_POLICY,
  });
  const confirmed = user
    ? ((options.optimistic
        ? client.getQueryData<NetworkSettings>(queryKey)
        : query.data) ?? GUEST)
    : GUEST;
  // Home and Settings can mount independently while the same viewer's writes are queued.
  const viewer = user?.id;
  const draftKey = ["network-draft", viewer];
  const readDraft = () => client.getQueryData<Draft>(draftKey);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!options.optimistic || !viewer) {
        return () => {
          // Confirmed feed readers ignore edits until the server accepts them.
        };
      }
      return client.getQueryCache().subscribe(({ query: entry }) => {
        if (
          entry.queryKey[0] === "network-draft" &&
          entry.queryKey[1] === viewer
        ) {
          notify();
        }
      });
    },
    [client, options.optimistic, viewer]
  );
  const draft = useSyncExternalStore(
    subscribe,
    () => (options.optimistic && viewer ? readDraft()?.preferences : undefined),
    () => null
  );
  const settings = draft
    ? {
        ...confirmed,
        preferences: draft,
        persona:
          draft.activeProfileId === confirmed.preferences.activeProfileId
            ? confirmed.persona
            : GUEST.persona,
      }
    : confirmed;
  const mutation = useMutation({
    mutationFn: async ({
      preferences,
      epoch: requestEpoch,
      sequence,
    }: {
      preferences: NetworkPreferences;
      epoch: number;
      sequence: number;
    }): Promise<NetworkSettings | null> => {
      const queued = readDraft();
      if (requestEpoch !== queued?.epoch) {
        throw new Error("The previous change failed. Please try again.");
      }
      // Each queued snapshot includes earlier choices. Only send the newest waiting snapshot.
      if (queued.sequence !== sequence) {
        return null;
      }
      const revision =
        client.getQueryData<NetworkSettings>(queryKey)?.revision ??
        confirmed.revision;
      const response = await fetch("/api/network/preferences", {
        body: JSON.stringify({ preferences, revision }),
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        method: "PUT",
      });
      if (!response.ok) {
        const problem = await response.json();
        throw new Error(problem.error ?? "Couldn't save network preferences");
      }
      return response.json();
    },
    mutationKey: queryKey,
    onError: async (error, variables) => {
      if (variables.epoch === readDraft()?.epoch) {
        toast({
          description: error.message,
          title: "Couldn't save Network settings",
          variant: "destructive",
        });
        client.setQueryData<Draft>(draftKey, {
          epoch: variables.epoch + 1,
          preferences: null,
          sequence: variables.sequence,
        });
        await client.invalidateQueries({ queryKey });
      }
    },
    onMutate: async () => {
      await client.cancelQueries({ queryKey });
    },
    onSuccess: (value, variables) => {
      const latest = readDraft();
      if (!value || !latest || latest.epoch !== variables.epoch) {
        return;
      }
      client.setQueryData(queryKey, value);
      if (variables.sequence !== latest.sequence) {
        return;
      }
      client.setQueryData<Draft>(draftKey, { ...latest, preferences: null });

      toast({
        description: "Your feeds will use these preferences.",
        title: "Network settings saved",
      });
      void client.resetQueries({
        queryKey: ["discovery-suggestions", user?.id ?? "guest", "active"],
      });
      window.dispatchEvent(new Event("network:settings-changed"));
      const channel =
        typeof BroadcastChannel === "undefined"
          ? null
          : new BroadcastChannel("asm-network-settings");
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel has no targetOrigin argument.
      channel?.postMessage("changed");
      channel?.close();
    },
    scope: { id: `network-settings:${user?.id ?? "guest"}` },
  });
  const pending = useIsMutating({ mutationKey: queryKey });
  return {
    ...query,
    error: mutation.error ?? query.error,
    isSaving: pending > 0,
    ready: !user || Boolean(query.data),
    save: (preferences: NetworkPreferences, onSaved?: () => void) => {
      if (!viewer || !query.data) {
        return;
      }
      const current = readDraft();
      const next = {
        epoch: current?.epoch ?? 0,
        preferences,
        sequence: (current?.sequence ?? 0) + 1,
      };
      client.setQueryData<Draft>(draftKey, next);
      mutation.mutate(next, {
        onSuccess: (value) => {
          if (value) {
            onSaved?.();
          }
        },
      });
    },
    scope: networkPreferenceScope(confirmed),
    settings,
    viewer,
  };
}
