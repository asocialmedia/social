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
