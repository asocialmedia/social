"use client";

import { clientLog } from "@asm/config/debug";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { useToast } from "@/lib/gooey-toast";
import { clearSessionStorage } from "@/lib/messages/secure/session-storage";

// React Compiler cannot lower dynamic `import()` expressions inside hooks, so
// the auth client is resolved through this plain module-scoped loader. The
// load stays lazy: it only runs when a logout actually happens.
function loadAuthClient() {
  return import("@/lib/auth/auth").then((module) => module.authClient);
}

async function clearOfflineSearch() {
  await Promise.allSettled([
    import("@/lib/messages/indexeddb-offline-search-cache").then((module) =>
      module.clearOfflineSearchOnLogout()
    ),
    import("@/lib/messages/indexeddb-search-index").then((module) =>
      module.clearLegacySearchIndexData()
    ),
  ]);
}
export function useLogout() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [logoutDialogOpen, setLogoutDialogOpen] = useState(false);

  const openLogoutDialog = useCallback(() => setLogoutDialogOpen(true), []);

  const closeLogoutDialog = useCallback(() => setLogoutDialogOpen(false), []);

  const handleLogout = useCallback(async () => {
    setLogoutDialogOpen(false);

    try {
      const authClient = await loadAuthClient();
      const result = await authClient.signOut({
        fetchOptions: { credentials: "include" },
      });
      if (result.error) {
        clientLog.error("Sign-out error:", result.error);
        toast({
          description: "Your session is still active. Please try again.",
          title: "Couldn’t sign out",
          variant: "destructive",
        });
        setLogoutDialogOpen(true);
        return;
      }

      queryClient.clear();
      try {
        clearSessionStorage();
      } catch (storageError) {
        clientLog.log("Failed to clear storage:", storageError);
      }
      await clearOfflineSearch();
      window.location.replace("/login");
    } catch (error) {
      clientLog.error("Sign-out error:", error);
      toast({
        description: "Your session is still active. Please try again.",
        title: "Couldn’t sign out",
        variant: "destructive",
      });
      setLogoutDialogOpen(true);
    }
  }, [queryClient, toast]);

  return {
    closeLogoutDialog,
    handleLogout,
    logoutDialogOpen,
    openLogoutDialog,
  };
}
