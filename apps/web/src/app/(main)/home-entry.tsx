"use client";

import type { ReactNode } from "react";

import { useSession } from "@/lib/auth/session-context";

import ClientHome from "./client-home";
import HomeComposer from "./home-composer";

// The layout already resolved the session. Returning to Home can use its
// mounted provider and feed cache while the guest-only server slot streams.
export default function HomeEntry({ children }: { children: ReactNode }) {
  const { user } = useSession();
  return user ? <ClientHome composer={<HomeComposer />} /> : children;
}
