import { DiscoveryInventory } from "./discovery-inventory";
import type { InventoryStore } from "./discovery-inventory-store";
import type { DiscoveryStore } from "./discovery-store";

type Source = NonNullable<ConstructorParameters<typeof DiscoveryInventory>[2]>;

// The stricter public inventory is a one-way input. Advisory results and
// continuation state have separate namespaces for each explicit-content policy.
export function advisoryDiscovery(
  publicRows: Pick<InventoryStore, "read">,
  advisory: InventoryStore,
  cursors: DiscoveryStore,
  source: Source,
  allowExplicit: boolean
) {
  const inventory = new DiscoveryInventory(
    {
      invalidate: (target) => advisory.invalidate(target),
      put: (posts, startedAt) => advisory.put(posts, startedAt),
      async read(ids) {
        const [shared, scoped] = await Promise.all([
          publicRows.read(ids),
          advisory.read(ids),
        ]);
        // Both inputs are bounded separately. A full advisory cache must
        // not evict the entire public stream before interest matching.
        // Prefer the advisory reader's current labels for overlapping identities.
        const unique = new Map(scoped.map((item) => [item.id, item]));
        for (const post of shared) {
          if (!unique.has(post.id)) {
            unique.set(post.id, post);
          }
        }
        return [...unique.values()];
      },
    },
    cursors,
    source,
    allowExplicit
  );
  return async (...args: [...Parameters<Source>, expanded?: boolean]) => {
    const [mode, cursor, locale, topics, content, expanded] = args;
    const local = await inventory.read(
      mode,
      cursor,
      locale,
      topics,
      content,
      true,
      expanded
    );
    if (local) {
      return local;
    }
    // A cursor from a previous release still belongs to the upstream reader.
    const startedAt = Date.now();
    const page = await source(mode, cursor, locale, topics, content);
    await advisory.put(page.items, startedAt).catch(() => null);
    return page;
  };
}
