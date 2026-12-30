import type { Metadata } from "next";

import { socialPreview } from "@/lib/seo/social-preview";

import TwoFactorForm from "./two-factor-form";

export const metadata: Metadata = {
  ...socialPreview("two-factor"),
  title: "Verify your sign-in",
};

export default function TwoFactorPage() {
  return <TwoFactorForm />;
}
