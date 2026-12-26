import { objectOf, textOf } from "./settings-api";

export function reviewDeletion(data: unknown, actor?: string) {
  const result = objectOf(data);
  const code = textOf(result?.receipt);
  const userId = textOf(result?.userId);
  if (
    !code ||
    !userId ||
    userId !== actor ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(userId) ||
    !/^[a-f0-9]{64}$/u.test(code)
  ) {
    return null;
  }
  return { code, userId };
}

export function deletionOwner(
  review: ReturnType<typeof reviewDeletion>,
  response: unknown,
  actor?: string
) {
  const result = objectOf(response);
  if (
    !review ||
    review.userId !== actor ||
    result?.status !== "accepted" ||
    result.receipt !== review.code
  ) {
    return null;
  }
  return review.userId;
}

export function describeDeletion(payload: unknown) {
  const row = objectOf(payload);
  if (row?.status === "completed") {
    return "Account deletion complete. Backups expire separately. Copies saved by other people may remain.";
  }
  if (
    !row ||
    !["scheduled", "finalizing"].includes(textOf(row.status) ?? "") ||
    typeof row.pending !== "boolean"
  ) {
    return null;
  }
  const purgeAt = new Date(textOf(row.purgeAt) ?? "");
  if (!Number.isFinite(purgeAt.getTime())) {
    return null;
  }
  const timing =
    row.status === "scheduled"
      ? `Final removal is scheduled for ${purgeAt.toLocaleString()}.`
      : "Final cleanup is pending. Check again later for confirmation.";
  const uploads = row.pending
    ? "Upload cleanup is in progress."
    : "No uploads are waiting for removal.";
  return `Deletion accepted. Sign-in is disabled and your profile is hidden. ${uploads} ${timing}`;
}
