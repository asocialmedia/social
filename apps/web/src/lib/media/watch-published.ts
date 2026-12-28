import { toast } from "@asm/ui/lib/gooey-toast";

import { rejectionCopy, watchMediaStatus } from "./media-upload-client";

// A successful submit clears the draft and its controllers. Keep only the
// media ID while waiting for a terminal outcome, never the local file.
export async function watchPublished(mediaId: string) {
  try {
    const result = await watchMediaStatus(mediaId, { background: true });
    if (result.status === "REJECTED") {
      toast({
        title: "Published attachment unavailable",
        description: rejectionCopy(result.rejectedReason),
        variant: "destructive",
      });
    }
  } catch {
    // A session change is not a processing failure.
  }
}
