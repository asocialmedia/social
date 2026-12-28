import { expect, mock, test } from "bun:test";

const toast = mock((_options: unknown) => {});
const watchMediaStatus = mock((id: string, _options: unknown) => {
  if (id === "expired") {
    return Promise.reject(new Error("Session expired"));
  }
  return Promise.resolve({ status: id, rejectedReason: "scan-failed" });
});
mock.module("@asm/ui/lib/gooey-toast", () => ({ toast }));
mock.module("./media-upload-client", () => ({
  watchMediaStatus,
  rejectionCopy: (reason: string) => reason,
}));
const { watchPublished } = await import("./watch-published");

test("only terminal failures notify the author after the draft clears", async () => {
  await Promise.all(
    ["READY", "DETACHED", "expired", "REJECTED"].map(watchPublished)
  );
  expect(watchMediaStatus).toHaveBeenCalledWith("REJECTED", {
    background: true,
  });
  expect(toast).toHaveBeenCalledTimes(1);
  expect(toast).toHaveBeenCalledWith({
    title: "Published attachment unavailable",
    description: "scan-failed",
    variant: "destructive",
  });
});
