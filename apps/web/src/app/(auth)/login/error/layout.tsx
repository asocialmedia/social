import type React from "react";

import { socialPreview } from "@/lib/seo/social-preview";

export default function ErrorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}

export const metadata = {
  ...socialPreview("login-error"),
  description: "Authentication error occurred during login",
  title: "Authentication Error",
};
