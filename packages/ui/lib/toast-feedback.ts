// Web and native share the same presentation for equivalent notices. Explicit
// symbols cover dynamic messages, where the title may contain user data.
const labels = {
  AtSign: ["mentions updated"],
  Ban: ["banned", "member banned"],
  BellOff: ["notifications off"],
  BellRing: ["notifications on"],
  BookmarkCheck: ["bookmarked"],
  BookmarkX: ["bookmark removed"],
  Check: [
    "posted",
    "post published",
    "gust published",
    "welcome to asocialmedia",
  ],
  Clock: [
    "requested",
    "request sent",
    "analysis in progress",
    "queued for when you’re back online",
  ],
  Copy: [
    "copied",
    "link copied",
    "media link copied",
    "message link copied",
    "join code copied",
    "join link copied",
    "transcript copied to clipboard",
  ],
  Download: ["download started", "saved to your gallery"],
  EyeOff: ["post hidden", "not interested"],
  Upvote: ["+1 aura", "amplified", "amplify"],
  Heart: ["liked on bluesky", "matches your interests"],
  HeartOff: ["like removed"],
  Info: [
    "no changes",
    "request already resolved",
    "no text detected",
    "some downloads are still in use",
    "open your browser to update",
  ],
  KeyRound: [
    "password added",
    "password reset",
    "passkey added",
    "setting up a new message key",
  ],
  Link2: [
    "account connected",
    "account linked",
    "new invite link",
    "new invite code",
  ],
  LockKeyhole: [
    "members only",
    "sign in required",
    "authentication required",
    "permission needed",
  ],
  LogOut: ["left"],
  Mail: [
    "contact",
    "email updated",
    "check your email",
    "check your inbox",
    "verification email sent",
    "email sent",
    "email link sent",
    "code sent",
    "code resent",
    "security code sent",
  ],
  MessageCirclePlus: [
    "eddie created",
    "eddy posted",
    "response posted",
    "response published",
  ],
  MessageCircleX: ["eddie deleted", "eddy deleted"],
  MicOff: ["recording without sound"],
  Pencil: ["updated", "post updated", "opened as fleet"],
  QrCode: ["qr code downloaded"],
  Save: [
    "saved",
    "network settings saved",
    "profile saved",
    "profile updated",
    "username updated",
  ],
  Send: ["message sent"],
  Share2: ["post shared", "story shared"],
  ShieldCheck: ["email two-factor authentication enabled", "sessions updated"],
  ShieldOff: [
    "passkey removed",
    "authenticator app removed",
    "two-factor authentication disabled",
  ],
  Sparkles: [
    "ai generated",
    "alt text generated from media analysis",
    "story ready",
  ],
  Trash2: [
    "deleted",
    "post deleted",
    "den deleted",
    "removed",
    "recent activity cleared",
    "offline downloads cleared",
    "messages reset",
  ],
  UpvoteRemoved: ["amplification removed"],
  Unlink: ["account unlinked", "disconnected", "bluesky disconnected"],
  Upload: ["file uploaded", "upload in progress", "media upload in progress"],
  UserCheck: [
    "member approved",
    "role updated",
    "member unbanned",
    "den handed over",
  ],
  UserMinus: [
    "unfollowed",
    "unfollowed in asm",
    "member removed",
    "request declined",
  ],
  UserPlus: [
    "followed",
    "following",
    "following in asm",
    "following in asocialmedia",
    "account created",
  ],
  Users: ["joined", "created", "community created"],
  DownvoteRemoved: ["mute removed", "unmuted"],
  Downvote: ["muted", "mute", "author muted in asocialmedia"],
  TriangleAlert: [
    "up to 5 people",
    "up to 5 tags",
    "not allowed with this media",
  ],
};

export type ToastSymbol = keyof typeof labels;

const symbols = new Map<string, ToastSymbol>();
for (const key of Object.keys(labels) as ToastSymbol[]) {
  for (const label of labels[key]) {
    symbols.set(label, key);
  }
}

export const GOOEY_FILL = "#232323";
export const ERROR_FILL = "#362326";

interface Notice {
  description?: unknown;
  symbol?: ToastSymbol;
  title?: string;
  variant?: "default" | "destructive";
}

export function toastFeedback({ description, symbol, title, variant }: Notice) {
  const label = title?.trim().toLowerCase().replace(/!+$/, "") ?? "";
  const error =
    variant === "destructive" ||
    /^(?:could(?:n['’]t| not) |wrong file type|file too big|too many files|sticker wasn['’]t updated)| (?:failed|unavailable)$/.test(
      label
    );
  if (error) {
    return {
      error: true,
      fill: ERROR_FILL,
      symbol: "TriangleAlert" as const,
      title: title || "Error",
    };
  }
  if (!title && description === "Post deleted") {
    return {
      error: false,
      fill: GOOEY_FILL,
      symbol: "Trash2" as const,
      title: "Deleted",
    };
  }
  if (!title && description === "Post updated") {
    return {
      error: false,
      fill: GOOEY_FILL,
      symbol: "Pencil" as const,
      title: "Updated",
    };
  }
  return {
    error: false,
    fill: GOOEY_FILL,
    symbol: symbol ?? symbols.get(label) ?? "Check",
    title: title || "Success",
  };
}
