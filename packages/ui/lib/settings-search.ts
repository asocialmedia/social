export type SettingsTab =
  | "profile"
  | "account"
  | "privacy"
  | "security"
  | "network"
  | "personalization";

interface SettingsEntry {
  description: string;
  id: string;
  keywords: string[];
  label: string;
  sectionId: string;
  tab: SettingsTab;
}

export const SETTINGS_CATALOG: SettingsEntry[] = [
  {
    description: "Recommendation profiles and the active one",
    id: "network-profiles",
    keywords: [
      "network",
      "recommendations",
      "profiles",
      "persona",
      "active profile",
      "switch profile",
    ],
    label: "Recommendation profiles",
    sectionId: "settings-network-profiles",
    tab: "network",
  },
  {
    description: "Interests that shape what this profile discovers",
    id: "network-interests",
    keywords: [
      "network",
      "interests",
      "topics",
      "persona",
      "recommendations",
      "discovery",
    ],
    label: "Interests",
    sectionId: "settings-network-interests",
    tab: "network",
  },
  {
    description: "Explicit 18+ content and topics you avoid",
    id: "network-moderation",
    keywords: [
      "network",
      "explicit",
      "18+",
      "nsfw",
      "explicit content",
      "adult",
      "sensitive",
      "avoid",
      "not interested",
      "muted",
      "blocked",
      "filters",
      "moderation",
    ],
    label: "Moderation & content filters",
    sectionId: "settings-network-explicit",
    tab: "network",
  },
  {
    description: "Content language and regional preference",
    id: "network-languages",
    keywords: [
      "network",
      "language",
      "languages",
      "region",
      "regional",
      "country",
      "locale",
    ],
    label: "Languages and region",
    sectionId: "settings-network-region",
    tab: "network",
  },
  {
    description: "Light, dark or your device appearance",
    id: "appearance",
    keywords: ["theme", "light", "dark", "system", "personalization"],
    label: "Appearance",
    sectionId: "settings-appearance",
    tab: "personalization",
  },
  {
    description: "Terms and Privacy Policy",
    id: "legal",
    keywords: ["legal", "terms", "privacy", "policy"],
    label: "Legal",
    sectionId: "settings-legal",
    tab: "privacy",
  },
  {
    description: "Change the name shown on your profile",
    id: "display-name",
    keywords: ["name", "displayname", "display name", "nickname", "handle"],
    label: "Display name",
    sectionId: "settings-profile",
    tab: "profile",
  },
  {
    description: "Edit your bio and about text",
    id: "bio",
    keywords: ["bio", "about", "description", "intro"],
    label: "Bio",
    sectionId: "settings-profile",
    tab: "profile",
  },
  {
    description: "Link your GitHub, X, LinkedIn and Reddit",
    id: "social-links",
    keywords: [
      "social",
      "links",
      "github",
      "twitter",
      "x",
      "linkedin",
      "reddit",
      "connect",
    ],
    label: "Social links",
    sectionId: "settings-profile",
    tab: "profile",
  },
  {
    description: "Change your @username handle",
    id: "username",
    keywords: ["username", "handle", "name", "@"],
    label: "Username",
    sectionId: "settings-username",
    tab: "account",
  },
  {
    description: "Update the email for your account",
    id: "email",
    keywords: ["email", "mail", "address", "inbox"],
    label: "Email address",
    sectionId: "settings-email",
    tab: "account",
  },
  {
    description: "Permanently remove your account",
    id: "delete-account",
    keywords: ["delete", "erase", "remove", "close"],
    label: "Delete account",
    sectionId: "settings-delete-account",
    tab: "account",
  },
  {
    description: "Connect or disconnect Google and Reddit",
    id: "linked-accounts",
    keywords: [
      "linked",
      "accounts",
      "google",
      "reddit",
      "connect",
      "oauth",
      "link",
      "sign-in",
      "signin",
      "sign in",
    ],
    label: "Sign-in methods",
    sectionId: "settings-linked-accounts",
    tab: "account",
  },
  {
    description: "Choose who can add you to a group without asking",
    id: "group-adds",
    keywords: [
      "privacy",
      "group",
      "groups",
      "den",
      "den",
      "add me",
      "who can add",
      "followers",
      "invite",
    ],
    label: "Who can add me to a group",
    sectionId: "settings-group-adds",
    tab: "privacy",
  },
  {
    description: "Reset your password via email",
    id: "password",
    keywords: [
      "password",
      "pass",
      "security",
      "reset",
      "login",
      "credential",
      "auth",
    ],
    label: "Change password",
    sectionId: "settings-password",
    tab: "security",
  },
  {
    description: "Turn email or authenticator two-factor on or off",
    id: "two-factor",
    keywords: [
      "2fa",
      "two-factor",
      "two factor",
      "mfa",
      "authenticator",
      "totp",
      "otp",
      "security",
    ],
    label: "Two-factor authentication",
    sectionId: "settings-two-factor",
    tab: "security",
  },
  {
    description: "Sign in with your device instead of a password",
    id: "passkeys",
    keywords: [
      "passkey",
      "passkeys",
      "biometric",
      "fingerprint",
      "faceid",
      "device",
    ],
    label: "Passkeys",
    sectionId: "settings-passkeys",
    tab: "security",
  },
  {
    description: "See and sign out devices signed in to your account",
    id: "sessions",
    keywords: [
      "sessions",
      "devices",
      "active",
      "signed in",
      "sign out everywhere",
      "revoke",
    ],
    label: "Active sessions",
    sectionId: "settings-sessions",
    tab: "security",
  },
  {
    description: "Connect or reconnect your Bluesky account",
    id: "bluesky",
    keywords: ["bluesky", "network", "connect", "oauth"],
    label: "Bluesky connection",
    sectionId: "settings-bluesky-connection",
    tab: "account",
  },
  {
    description: "Connect your home server or disconnect your account",
    id: "mastodon",
    keywords: ["mastodon", "fediverse", "connect", "oauth", "server"],
    label: "Mastodon connection",
    sectionId: "settings-mastodon-connection",
    tab: "account",
  },
  {
    description: "Show, warn or hide labeled posts and profiles",
    id: "bluesky-labels",
    keywords: ["bluesky", "labeler", "labels", "warnings", "visibility"],
    label: "Bluesky labels",
    sectionId: "settings-network-bluesky-labels",
    tab: "network",
  },
  {
    description: "Learned interests and activity reset",
    id: "activity",
    keywords: ["learning", "activity", "reset"],
    label: "Recent learning",
    sectionId: "settings-network-activity",
    tab: "network",
  },
  {
    description: "Not interested and excluded subjects",
    id: "avoid",
    keywords: ["avoid", "filter", "topics", "mute"],
    label: "Avoid topics",
    sectionId: "settings-network-avoid",
    tab: "network",
  },
];

export const TAB_LABELS: Record<SettingsTab, string> = {
  account: "Account",
  network: "Network",
  personalization: "Personalization",
  privacy: "Privacy",
  profile: "Profile",
  security: "Security",
};

export function searchSettings(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [];
  }
  return SETTINGS_CATALOG.filter(
    (entry) =>
      entry.label.toLowerCase().includes(q) ||
      entry.keywords.some((keyword) => keyword.includes(q))
  ).slice(0, 8);
}
