import { createStore } from "zustand";

import { createDraftDelivery } from "../lib/draft-delivery";
import type { StagedAttachment } from "../lib/message-attachment-upload";

export interface OutgoingDraft {
  attachments: StagedAttachment[];
  caption: string;
  postId?: string;
  replyTo: { id: string; senderId: string } | null;
}

interface Submission {
  draft: OutgoingDraft;
  delivery: ReturnType<typeof createDraftDelivery>;
  status: "sending" | "failed";
}

export function createMessageSubmissions() {
  return createStore(() => ({
    entries: new Map<string, Submission>(),
  }));
}

export const messageSubmissions = createMessageSubmissions();
type Submissions = ReturnType<typeof createMessageSubmissions>;

function setSubmission(
  store: Submissions,
  key: string,
  submission?: Submission
) {
  const entries = new Map(store.getState().entries);
  if (submission) {
    entries.set(key, submission);
  } else {
    entries.delete(key);
  }
  store.setState({ entries });
}

export function startSubmission(
  store: Submissions,
  key: string,
  draft: OutgoingDraft | undefined,
  nextId: () => string
) {
  const previous = store.getState().entries.get(key);
  if (draft ? previous : previous?.status !== "failed") {
    return;
  }
  const outgoing = draft ?? previous?.draft;
  if (!outgoing) {
    return;
  }
  const submission: Submission = {
    delivery: previous?.delivery ?? createDraftDelivery(nextId),
    draft: outgoing,
    status: "sending",
  };
  setSubmission(store, key, submission);
  return submission;
}

export function settleSubmission(
  store: Submissions,
  key: string,
  submission: Submission,
  failed: boolean
) {
  if (store.getState().entries.get(key) === submission) {
    setSubmission(
      store,
      key,
      failed ? { ...submission, status: "failed" } : undefined
    );
  }
}

export function discardSubmission(store: Submissions, key: string) {
  const submission = store.getState().entries.get(key);
  if (submission?.status === "failed") {
    setSubmission(store, key);
    return submission.draft;
  }
}
