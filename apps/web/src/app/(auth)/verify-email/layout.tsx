import type { ReactNode } from "react";

import { socialPreview } from "@/lib/seo/social-preview";

export const metadata = {
  ...socialPreview("verify-email"),
  title: "Verify your email",
};

export default function VerifyEmailLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
