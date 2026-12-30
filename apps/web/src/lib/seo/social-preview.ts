import { siteConfig } from "@asm/ui/meta/site";
import type { Metadata } from "next";

export const previewTitles = {
  home: siteConfig.brandLine,
  about: "About asocialmedia",
  bluesky: "Bluesky",
  "bluesky-following": "Bluesky follows",
  "bluesky-profile": "Bluesky profile",
  bookmarks: "Bookmarks",
  camera: "Camera",
  channel: "Chat channels",
  chat: "Community chat",
  communities: "Communities",
  community: "Community",
  "community-settings": "Community settings",
  "confirm-reset": "Choose a new password",
  "deletion-status": "Account deletion status",
  discover: "Explore",
  feeds: "Custom feeds",
  followers: "Followers",
  following: "Following",
  gusts: "Gusts",
  hackernews: "Hacker News",
  hashtag: "Hashtags",
  invite: "Join a Den",
  lemmy: "Lemmy communities",
  login: "Sign in",
  "login-error": "Sign-in help",
  mastodon: "Mastodon",
  "mastodon-profile": "Mastodon profile",
  media: "Photos and videos",
  messages: "Messages",
  notifications: "Notifications",
  post: "Posts",
  privacy: "Privacy",
  profile: "Profile",
  "reset-password": "Reset password",
  settings: "Settings",
  signup: "Create an account",
  soon: "Coming soon",
  support: "Support",
  terms: "Terms of service",
  thread: "Chat threads",
  "two-factor": "Two-factor authentication",
  verify: "Verify media",
  "verify-email": "Verify your email",
  watch: "Watch",
  world: "World",
};

type Preview = keyof typeof previewTitles;

export function socialImage(name: Preview) {
  return {
    alt: `${siteConfig.name} — ${previewTitles[name]}`,
    height: 630,
    url: name === "home" ? siteConfig.ogImage : `/og/${name}.jpg`,
    width: 1200,
  };
}

export function socialPreview(name: Preview) {
  const images = [socialImage(name)];
  return {
    openGraph: {
      images,
      locale: siteConfig.locale,
      siteName: siteConfig.name,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      creator: siteConfig.twitterCreator,
      images,
    },
  } satisfies Metadata;
}
