import { useRef, useState } from "react";

export interface ShareTarget {
  id: string;
  label: string;
  avatarUrl: string | null;
  slug?: string;
}

export function targetKey(target: Pick<ShareTarget, "id" | "slug">) {
  return JSON.stringify([target.slug ?? null, target.id]);
}

export function useShareSelection(
  send: (target: ShareTarget, caption: string) => Promise<unknown>,
  setPending: (pending: boolean) => void,
  complete: (count: number) => void
) {
  const [targets, setTargets] = useState<ShareTarget[]>([]);
  const [caption, setCaption] = useState("");
  const [sent, setSent] = useState<string[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const lock = useRef(false);
  function state(target: Pick<ShareTarget, "id" | "slug">) {
    const key = targetKey(target);
    return {
      selected: targets.some((t) => targetKey(t) === key),
      delivered: sent.includes(key),
    };
  }
  function toggle(target: ShareTarget) {
    const key = targetKey(target);
    if (lock.current || sent.includes(key)) {
      return;
    }
    setFailed((old) => old.filter((k) => k !== key));
    setTargets((old) =>
      old.some((t) => targetKey(t) === key)
        ? old.filter((t) => targetKey(t) !== key)
        : [...old, target]
    );
  }
  async function submit() {
    if (lock.current || !targets.length) {
      return;
    }
    lock.current = true;
    setPending(true);
    setProgress(0);
    setFailed([]);
    const remaining: ShareTarget[] = [];
    const successes: string[] = [];
    // Keep sends sequential so each conversation's key preparation and errors are independent.
    for (const target of targets) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- Limit delivery to one chat at a time to avoid request bursts.
        await send(target, caption);
        successes.push(targetKey(target));
      } catch {
        remaining.push(target);
      }
      setProgress(successes.length + remaining.length);
    }
    setSent([...sent, ...successes]);
    setTargets(remaining);
    setFailed(remaining.map(targetKey));
    setPending(false);
    lock.current = false;
    if (!remaining.length) {
      complete(sent.length + successes.length);
    }
  }
  return {
    targets,
    caption,
    setCaption,
    toggle,
    state,
    submit,
    progress,
    failed: failed.length,
    hasChannels: targets.some((t) => t.slug),
  };
}
export type ShareSelection = ReturnType<typeof useShareSelection>;
