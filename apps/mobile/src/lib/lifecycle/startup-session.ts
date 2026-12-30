import { authClient, readStoredSession } from "@/features/auth/lib/auth-client";

// Hydrate the existing Better Auth cache before mounting account-scoped
// screens. Its request hook otherwise restores this only after mount.
export async function hydrateSession(): Promise<void> {
  const atom = authClient.$store.atoms.session;
  // get() mounts the query and starts a refresh that can change the atom
  // during the disk read. Take a passive snapshot until the cache is ready.
  const initial = atom.value;
  if (!initial || initial.data || !initial.isPending || initial.error) {
    return;
  }
  const raw = await readStoredSession();
  if (!raw) {
    return;
  }
  const cached = JSON.parse(raw) as NonNullable<typeof initial.data> | null;
  if (
    cached?.user?.id &&
    cached.session?.id &&
    new Date(cached.session.expiresAt).getTime() > Date.now() &&
    atom.value === initial
  ) {
    atom.set({ ...initial, data: cached, error: null, isPending: false });
  }
}
