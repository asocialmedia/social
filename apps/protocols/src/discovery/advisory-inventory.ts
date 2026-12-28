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
        // Prefer the advisory reader's current labels for overlapping identities.
        const unique = new Map(scoped.map((item) => [item.id, item]));
        for (const post of shared) {
          if (unique.size >= 2000) {
            break;
          }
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
  return async (...args: Parameters<Source>) => {
    const [mode, cursor, locale, topics, content] = args;
    const local = await inventory.read(mode, cursor, locale, topics, content);
    if (local) {
      return local;
    }
    // A cursor from a previous release still belongs to the upstream reader.
    const startedAt = Date.now();
    const page = await source(...args);
    await advisory.put(page.items, startedAt).catch(() => null);
    return page;
  };
}
