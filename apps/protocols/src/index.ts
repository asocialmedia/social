import type { ProtocolDiagnostic } from "@asm/protocols/contracts";
// oxlint-disable promise/prefer-await-to-then
import type RedisConnection from "ioredis";

import { version } from "../package.json";
import type { SubjectNomination } from "./discovery/mastodon-subject-directory";
import type { ProtocolIngestionQueue } from "./ingestion/ingestion-queue";
import { loadProtocolsEnvironment } from "./runtime/load-env";

export async function startProtocols() {
  loadProtocolsEnvironment();
  process.env.OTEL_SERVICE_NAME ??= "asm-protocols";
  process.env.OPENOBSERVE_LOG_STREAM ??= "asm_protocols_logs";
  process.env.OPENOBSERVE_METRIC_STREAM ??= "asm_protocols_metrics";
  process.env.OPENOBSERVE_TRACE_STREAM ??= "asm_protocols_traces";
  const { createLogger, initTelemetry } = await import("@asm/logger");
  const telemetry = initTelemetry({
    serviceName: "asm-protocols",
    version,
  });
  const logger = createLogger({ serviceName: process.env.OTEL_SERVICE_NAME });
  const { readConfig } = await import("./runtime/config");
  let config: ReturnType<typeof readConfig>;
  try {
    config = readConfig(process.env);
  } catch (error) {
    logger.error(
      {
        reason:
          error instanceof Error ? error.message : "Invalid configuration",
      },
      "Protocols configuration failed"
    );
    await telemetry.shutdown();
    throw error;
  }
  if (config.mode === "read-worker") {
    const { startReadWorker } = await import("./reader/read-worker");
    try {
      return await startReadWorker(config, logger, telemetry);
    } catch (error) {
      await telemetry.shutdown();
      throw error;
    }
  }
  const { createReadWorkerPool } = await import("./reader/read-worker-pool");
  const {
    createProtocolFeedPublisher,
    createUpstreamHealth,
    createWorkerDiscovery,
  } = await import("./runtime/feed-authority");
  // Cover the configured remote attempt and a usable local fallback in one bounded read.
  const readTimeoutMs = config.workerTimeoutMs + 1700;
  const initialWorkers = config.workerRosterRedisUrl ? [] : config.workers;
  const pool =
    config.workers.length || config.redisUrl
      ? createReadWorkerPool({
          localReserveMs: 1300,
          logger,
          nodes: initialWorkers,
          requestTimeoutMs: readTimeoutMs,
          timeoutMs: config.workerTimeoutMs,
        })
      : undefined;
  let hydrationNodes = initialWorkers.map((node) => node.id);
  const [
    { createProtocolsApp },
    { createProtocolObserver, createDiscoveryWarmupFailureReporter },
    { BlueskyClient },
  ] = await Promise.all([
    import("./http/app"),
    import("./runtime/observability"),
    import("@asm/protocols/bluesky"),
  ]);
  const reportUpstream = createProtocolObserver(logger);
  const upstreamHealth = createUpstreamHealth();
  const observe = (event: ProtocolDiagnostic) => {
    reportUpstream(event);
    upstreamHealth.observe(event);
  };
  const pooledConcurrency = Math.min(32, 16 + config.workers.length * 8);
  const client = new BlueskyClient({
    fetch: pool?.fetch,
    maxConcurrentRequests: pooledConcurrency,
    queueWaitMs: 500,
    maxRetries: 0,
    observe,
    repositoryFetch: globalThis.fetch,
    timeoutMs: readTimeoutMs,
  });
  const explicitClient = new BlueskyClient({
    allowExplicitMedia: true,
    fetch: pool?.fetch,
    maxConcurrentRequests: 8,
    queueWaitMs: 500,
    maxRetries: 0,
    observe,
    timeoutMs: readTimeoutMs,
  });
  const searchClient = new BlueskyClient({
    fetch: pool?.fetch,
    maxConcurrentRequests: config.searchConcurrency,
    maxRetries: 0,
    observe,
    timeoutMs: readTimeoutMs,
  });
  const explicitSearchClient = new BlueskyClient({
    allowExplicitMedia: true,
    fetch: pool?.fetch,
    maxConcurrentRequests: config.searchConcurrency,
    maxRetries: 0,
    observe,
    timeoutMs: readTimeoutMs,
  });
  const health = {
    connected: false,
    draining: false,
    jetstreamEnabled: config.jetstreamEnabled,
    lastEventAt: null as number | null,
    lastSourceEventAt: null as number | null,
    leaseHeld: false,
    processedEvents: 0,
  };
  const discoveryHealth = { ...health };
  const abort = new AbortController();
  let worker = Promise.resolve();
  let closeRedis: (() => Promise<void>) | undefined;
  const { BlueskyDiscovery } = await import("./discovery/discovery");
  const {
    MemoryDiscoveryStore,
    RedisDiscoveryStore,
    discoveryStoreCapacity,
    inventoryCursorCapacity,
  } = await import("./discovery/discovery-store");
  let redis: RedisConnection | undefined;
  let state: RedisConnection | undefined;
  let cache: RedisConnection | undefined;
  if (config.redisUrl) {
    const { default: Redis } = await import("ioredis");
    const connect = (url: string) =>
      new Redis(url, {
        commandTimeout: 2000,
        connectTimeout: 3000,
        enableOfflineQueue: false,
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        retryStrategy: (attempt) => Math.min(attempt * 250, 5000),
      });
    redis = connect(config.redisUrl);
    state = config.stateRedisUrl ? connect(config.stateRedisUrl) : redis;
    cache = config.cacheRedisUrl ? connect(config.cacheRedisUrl) : redis;
    const connections = new Set([redis, state, cache]);
    for (const connection of connections) {
      let role = "queue";
      if (connection !== redis) {
        role = connection === state ? "state" : "cache";
      }
      let lastErrorAt = 0;
      connection.on("error", () => {
        if (Date.now() - lastErrorAt > 30_000) {
          lastErrorAt = Date.now();
          logger.warn(
            { event: "redis.unavailable", role },
            "Protocols storage unavailable; reconnecting"
          );
        }
      });
      connection.on("ready", () =>
        logger.info({ event: "redis.ready", role }, "Protocols storage ready")
      );
      void connection.connect().catch(() => {
        // ioredis retries in the background.
      });
    }
    closeRedis = async () => {
      const { abortable } = await import("@asm/protocols/discovery");
      await Promise.all(
        [...connections].map(async (connection) => {
          try {
            if (connection.status === "ready") {
              await abortable(connection.quit(), AbortSignal.timeout(2500));
            }
          } finally {
            connection.disconnect();
          }
        })
      );
    };
  }
  const { createCachedBlueskyClient } = await import("./cache/cache-client");
  const { DiscoveryInventory, RedisInventoryStore } =
    await import("./discovery/discovery-inventory");
  const {
    createDiscoveryIngestion,
    createHydrationReader,
    hydrateDiscoveryBatch,
  } = await import("./discovery/discovery-ingestion");
  const { createBlueskySearch } = await import("./http/search");
  const {
    createRedisReadStore,
    INVENTORY_EVENTS_CHANNEL,
    PROTOCOL_INVALIDATIONS_CHANNEL,
  } = await import("@asm/protocols/discovery");
  const { advisoryDiscovery } = await import("./discovery/advisory-inventory");
  const inventoryStore = redis ? new RedisInventoryStore(redis) : undefined;
  // No advisory result or cursor can be reused by more restrictive readers.
  function createAdvisoryReader(allowExplicit: boolean) {
    const key = allowExplicit ? "advisory-adult" : "advisory";
    const reader = createCachedBlueskyClient(
      new BlueskyClient({
        allowExplicitMedia: allowExplicit,
        allowAdvisories: true,
        fetch: pool?.fetch,
        maxConcurrentRequests: 6,
        queueWaitMs: 500,
        maxRetries: 0,
        observe,
        timeoutMs: readTimeoutMs,
      }),
      cache,
      `asm:protocols:cache:${key}-v1`
    );
    const discovery = new BlueskyDiscovery(reader, undefined, {
      allowExplicit,
      sourceTimeoutMs: readTimeoutMs,
      store: redis
        ? new RedisDiscoveryStore(redis, {
            ...discoveryStoreCapacity,
            scope: `asm:protocols:{discovery:${key}:v1}`,
          })
        : new MemoryDiscoveryStore(),
    });
    const scoped = redis
      ? new RedisInventoryStore(redis, `asm:protocols:{inventory:${key}:v1}`)
      : undefined;
    const read =
      redis && scoped && inventoryStore
        ? advisoryDiscovery(
            inventoryStore,
            scoped,
            new RedisDiscoveryStore(redis, {
              ...inventoryCursorCapacity,
              scope: `asm:protocols:{inventory-cursors:${key}:v1}`,
            }),
            discovery.read.bind(discovery),
            allowExplicit
          )
        : discovery.read.bind(discovery);
    return { client: reader, read, scoped };
  }
  const advisorySafe = createAdvisoryReader(false);
  const advisoryAdult = createAdvisoryReader(true);
  const advisoryReader = (explicit: boolean) =>
    explicit ? advisoryAdult : advisorySafe;
  const advisoryClient = (explicit: boolean) => advisoryReader(explicit).client;
  const search = createBlueskySearch({
    client: searchClient,
    advisoryClient,
    concurrency: config.searchConcurrency,
    explicitClient: explicitSearchClient,
    store: cache ? createRedisReadStore(cache) : undefined,
  });
  const effectiveClient = cache
    ? createCachedBlueskyClient(client, cache)
    : client;
  const effectiveExplicitClient = cache
    ? createCachedBlueskyClient(
        explicitClient,
        cache,
        "asm:protocols:cache:explicit-v2"
      )
    : explicitClient;
  const discovery = new BlueskyDiscovery(effectiveClient, undefined, {
    sourceTimeoutMs: readTimeoutMs,
    store: redis
      ? new RedisDiscoveryStore(redis, discoveryStoreCapacity)
      : new MemoryDiscoveryStore(),
  });
  // Keep background Jetstream hydration bounded so interactive reads retain headroom.
  const hydrationReads =
    inventoryStore && redis
      ? createHydrationReader(effectiveClient, 4)
      : undefined;
  const closeHydrationReads = hydrationReads?.close;
  let ingestionQueue: ProtocolIngestionQueue | undefined;
  if (
    config.ingestionQueueEnabled &&
    redis &&
    config.redisUrl &&
    inventoryStore &&
    hydrationReads
  ) {
    const { createIngestionQueue } =
      await import("./ingestion/ingestion-queue");
    const connection = redis;
    ingestionQueue = createIngestionQueue({
      allowedNodes: () => hydrationNodes,
      coordinator: true,
      hydrate: (ids, startedAt) =>
        hydrateDiscoveryBatch(
          {
            client: hydrationReads.client,
            publish: (committedIds) =>
              connection.publish(
                INVENTORY_EVENTS_CHANNEL,
                JSON.stringify(committedIds)
              ),
            store: inventoryStore,
          },
          ids,
          startedAt
        ),
      logger,
      node: "local",
      redis,
      redisUrl: config.redisUrl,
    });
  }
  const inventory =
    inventoryStore && redis
      ? new DiscoveryInventory(
          inventoryStore,
          new RedisDiscoveryStore(redis, {
            ...inventoryCursorCapacity,
            scope: "asm:protocols:{inventory-cursors:v2}",
          }),
          async (mode, cursor, locale, topics, content) => {
            const startedAt = Date.now();
            return remember(
              await discovery.read(mode, cursor, locale, topics, content),
              startedAt
            );
          }
        )
      : undefined;
  const invalidationOrigin = crypto.randomUUID();
  const ingestion =
    inventoryStore && redis && state && hydrationReads
      ? createDiscoveryIngestion({
          client: {
            ...hydrationReads.client,
            invalidate: (target) => effectiveClient.invalidate(target),
          },
          dispatch: ingestionQueue?.enqueue,
          logger,
          publish: (committedIds) =>
            redis?.publish(
              INVENTORY_EVENTS_CHANNEL,
              JSON.stringify(committedIds)
            ),
          publishInvalidation: (event) =>
            state.publish(
              PROTOCOL_INVALIDATIONS_CHANNEL,
              JSON.stringify({
                did: event.did,
                kind: event.kind,
                origin: invalidationOrigin,
                ...(event.kind === "commit" &&
                event.commit.collection === "app.bsky.feed.post"
                  ? {
                      uri: `at://${event.did}/${event.commit.collection}/${event.commit.rkey}`,
                    }
                  : {}),
              })
            ),
          store: inventoryStore,
        })
      : undefined;
  const remember = async (
    page: Awaited<ReturnType<typeof discovery.read>>,
    startedAt: number
  ) => {
    await inventoryStore?.put(page.items, startedAt).catch(() => {
      // A cache outage does not discard a successful upstream result.
    });
    return page;
  };
  const discover: NonNullable<
    Parameters<typeof createProtocolsApp>[0]["discover"]
  > = async (
    mode,
    cursor,
    locale = "",
    topics = [],
    content = "all",
    inventoryOnly = false,
    expanded = false
  ) => {
    ingestion?.watch(topics);
    const local = await inventory
      ?.read(mode, cursor, locale, topics, content, !inventoryOnly, expanded)
      .catch((error: unknown) => {
        if (cursor) {
          throw error;
        }
        return null;
      });
    if (local) {
      return local;
    }
    if (inventoryOnly) {
      return { cursor: null, items: [], partial: true };
    }
    const startedAt = Date.now();
    return remember(
      await discovery.read(mode, cursor, locale, topics, content),
      startedAt
    );
  };
  const explicitDiscovery = new BlueskyDiscovery(
    effectiveExplicitClient,
    undefined,
    {
      allowExplicit: true,
      sourceTimeoutMs: readTimeoutMs,
      store: redis
        ? new RedisDiscoveryStore(redis, {
            ...discoveryStoreCapacity,
            scope: "asm:protocols:{discovery:explicit:v1}",
          })
        : new MemoryDiscoveryStore(),
    }
  );
  const explicitInventoryStore = redis
    ? new RedisInventoryStore(redis, "asm:protocols:{inventory:explicit:v2}")
    : undefined;
  const readExplicitSource = async (
    mode: Parameters<typeof explicitDiscovery.read>[0],
    cursor?: string,
    locale = "",
    topics: string[] = [],
    content: Parameters<typeof explicitDiscovery.read>[4] = "all"
  ) => {
    const startedAt = Date.now();
    const page = await explicitDiscovery.read(
      mode,
      cursor,
      locale,
      topics,
      content
    );
    await explicitInventoryStore?.put(page.items, startedAt).catch(() => null);
    return page;
  };
  const explicitInventory =
    explicitInventoryStore && inventoryStore && redis
      ? new DiscoveryInventory(
          {
            invalidate: (target) => explicitInventoryStore.invalidate(target),
            put: (posts, startedAt) =>
              explicitInventoryStore.put(posts, startedAt),
            read: async () => {
              const pages = await Promise.all([
                inventoryStore.read(),
                explicitInventoryStore.read(),
              ]);
              return [
                ...new Map(
                  pages.flat().map((post) => [post.id, post])
                ).values(),
              ];
            },
          },
          new RedisDiscoveryStore(redis, {
            ...inventoryCursorCapacity,
            scope: "asm:protocols:{inventory-cursors:explicit:v2}",
          }),
          readExplicitSource,
          true
        )
      : undefined;
  const explicitDiscover: NonNullable<
    Parameters<typeof createProtocolsApp>[0]["discover"]
  > = async (
    mode,
    cursor,
    locale = "",
    topics = [],
    content = "all",
    inventoryOnly = false,
    expanded = false
  ) => {
    ingestion?.watch(topics);
    const local = await explicitInventory?.read(
      mode,
      cursor,
      locale,
      topics,
      content,
      !inventoryOnly,
      expanded
    );
    if (local) {
      // Safe cached candidates can render immediately while the opt-in pool replenishes separately.
      if (!cursor && !inventoryOnly) {
        void readExplicitSource(mode, undefined, locale, topics, content).catch(
          () => null
        );
      }
      return local;
    }
    if (inventoryOnly) {
      return { cursor: null, items: [], partial: true };
    }
    return readExplicitSource(mode, cursor, locale, topics, content);
  };
  let stopLive: (() => void) | undefined;
  if (redis && state) {
    const { createDiscoveryLive, discoveryWatchSchema } =
      await import("./discovery/discovery-live");
    const { warmDiscoveryInventory, createDiscoveryWarmupRunner } =
      await import("./discovery/discovery-warmup");
    const { DISCOVERY_WATCH_CHANNEL, mastodonDiscoveryInstances } =
      await import("@asm/protocols/discovery");
    const { createMastodonRefresh, mastodonCandidates, mastodonRefreshSlot } =
      await import("./discovery/mastodon-inventory");
    const { mastodonReconciliation } =
      await import("./discovery/mastodon-resource");
    const { savedMastodonSweep, rotatingSavedMastodonSweep } =
      await import("./discovery/mastodon-saved");
    const savedSweeps = mastodonDiscoveryInstances.flatMap((instance) =>
      pool && config.asmUrl && config.token
        ? [
            savedMastodonSweep(redis, pool.fetch, instance, {
              asmUrl: config.asmUrl,
              token: config.token,
            }),
          ]
        : []
    );
    if (pool && config.asmUrl && config.token) {
      savedSweeps.push(
        rotatingSavedMastodonSweep(redis, pool.fetch, {
          asmUrl: config.asmUrl,
          token: config.token,
        })
      );
    }
    let nextSavedCheck = 0;
    let mastodonActiveUntil = 0;
    let mastodonVideoUntil = 0;
    const { editionSignalsKey, mastodonSubjectKey } =
      await import("@asm/protocols/contracts");
    let editorial: { until: number; terms: string[] } = { until: 0, terms: [] };
    const refreshEditorial = async () => {
      const raw = await publisher.get(editionSignalsKey);
      if (!raw || raw.length > 32_768) {
        return;
      }
      const terms: unknown = JSON.parse(raw);
      if (
        Array.isArray(terms) &&
        terms.length <= 128 &&
        terms.every(
          (term) =>
            typeof term === "string" && /^[\p{L}\p{N}_]{3,48}$/u.test(term)
        )
      ) {
        editorial = { until: Date.now() + 90_000, terms };
      }
    };
    const { OriginSampling } = await import("./discovery/origin-sampling");
    const { createPeerDirectory } = await import("./discovery/mastodon-peers");
    const { sampleSubjects, targetOrigins } =
      await import("./discovery/mastodon-subject-directory");
    const directory = createPeerDirectory(redis);
    let targets: SubjectNomination[] = [];
    let exactOrigins = new Set<string>();
    const acceptPeers = process.env.ASM_MASTODON_PEERS !== "0";
    const nominate = (issuer: string, rows: unknown[]) => {
      void directory
        .observe(issuer, rows)
        .catch(() =>
          logger.warn(
            { event: "discovery.peers.report_failed" },
            "Peer report deferred"
          )
        );
    };
    const refresher = (instance: string, peerPosition?: number) => {
      const peer = peerPosition !== undefined;
      const origin = peer ? "peer" : instance;
      const sampler = new OriginSampling();
      return createMastodonRefresh(
        redis,
        abort.signal,
        (accepted, failed) => {
          logger.info(
            { event: "discovery.mastodon", instance: origin, accepted, failed },
            "Mastodon inventory refresh"
          );
        },
        (signal, since, previous, account, local) =>
          mastodonCandidates(
            signal,
            pool?.fetchInventory,
            instance,
            since,
            config.jetstreamEnabled || Date.now() < mastodonVideoUntil,
            previous,
            (stats) =>
              logger.info(
                {
                  event: "discovery.mastodon.stages",
                  instance: origin,
                  ...stats,
                },
                "Mastodon verification stages"
              ),
            {
              account,
              local,
              sampler,
              peerPosition,
              targets: Date.now() < peerExpiry ? targets : [],
              exactOnly: exactOrigins.has(instance),
              nominate: !peer && acceptPeers ? nominate : undefined,
              global: ingestion?.publicSubjects(),
              editorial: editorial.until > Date.now() ? editorial.terms : [],
            }
          ),
        instance,
        pool ? mastodonReconciliation(redis, pool.fetch, instance) : undefined
      );
    };
    const seeds = mastodonDiscoveryInstances.map((instance) =>
      refresher(instance)
    );
    let peers = new Map<string, ReturnType<typeof refresher>>();
    let peerExpiry = 0;
    let nextPeers = 0;
    const renewPeers = async () => {
      const [broad, sample] = await Promise.all([
        directory.refresh(),
        sampleSubjects(
          redis,
          abort.signal,
          ingestion?.publicSubjects() ?? [],
          editorial.until > Date.now() ? editorial.terms : []
        ).catch(() => null),
      ]);
      targets = sample?.targets ?? [];
      const exact = targetOrigins(targets, broad);
      exactOrigins = new Set(exact);
      const names = [...broad, ...exact];
      await redis.set(mastodonSubjectKey, JSON.stringify(exact), "EX", 130);
      peers = new Map(
        names.map((name, index) => [
          name,
          peers.get(name) ?? refresher(name, seeds.length + index),
        ])
      );
      peerExpiry = Date.now() + 90_000;
      logger.info(
        {
          event: "discovery.peers",
          origins: peers.size,
          exactOrigins: exact.length,
          targets: targets.length,
          sampled: sample?.sampled ?? 0,
          confirmed: sample?.confirmed ?? 0,
          failed: sample?.failed ?? 1,
        },
        "Public origin directory refreshed"
      );
    };
    const refreshMastodon = () => {
      const now = Date.now();
      if (acceptPeers && now >= nextPeers) {
        nextPeers = now + 60_000;
        void renewPeers().catch(() =>
          logger.warn(
            { event: "discovery.peers.failed" },
            "Peer refresh deferred"
          )
        );
      }
      const active = now < peerExpiry ? [...seeds, ...peers.values()] : seeds;
      return active[mastodonRefreshSlot(now, active.length)]?.();
    };
    const publisher = redis;
    const reportWarmupFailure = createDiscoveryWarmupFailureReporter(logger);
    const runWarmup = createDiscoveryWarmupRunner();
    const subscriber = redis.duplicate({ lazyConnect: true });
    subscriber.on("error", () => {
      // Existing health and storage logging owns Redis availability reporting.
    });
    const { tryRecentSupply } = await import("./discovery/recent-supply");
    const live = createDiscoveryLive({
      inventory: inventoryStore,
      publish: (channel, message) => publisher.publish(channel, message),
      read: async ({ mode, locale, topics, content, explicit }, refresh) => {
        ingestion?.watch(topics);
        const liveInventory = explicit ? explicitInventory : inventory;
        const local = await liveInventory
          ?.read(mode, undefined, locale, topics, content, false)
          .catch(() => null);
        if (
          inventoryStore &&
          liveInventory &&
          hydrationReads &&
          process.env.ASM_RECENT_SUPPLY !== "0"
        ) {
          const onFailure = (error: unknown) => {
            logger.warn(
              {
                event: "discovery.recent.failed",
                mode,
                content,
                error: error instanceof Error ? error.name : "unknown",
              },
              "Optional discovery sample failed"
            );
          };
          const sampled = await tryRecentSupply(
            {
              client: {
                searchPosts: effectiveClient.searchPosts.bind(effectiveClient),
                allowsRecommendations:
                  hydrationReads.client.allowsRecommendations,
              },
              acquire: async (key) =>
                (await publisher.set(key, "1", "EX", 75, "NX")) === "OK",
              inventory: inventoryStore,
              publish: (ids) =>
                publisher.publish(
                  INVENTORY_EVENTS_CHANNEL,
                  JSON.stringify(ids)
                ),
              watch: { mode, locale, topics, content, explicit },
              head: local?.items ?? [],
              now: Date.now(),
            },
            onFailure
          );
          if (sampled === null && local?.items.length) {
            return local;
          }
          if (sampled) {
            logger.info(
              { event: "discovery.recent", ...sampled },
              "Recent public supply"
            );
            // Re-read through all watch gates. A rising candidate can enter
            // Latest immediately but cannot enter Trending until it qualifies.
            const updated = sampled.eligible
              ? await liveInventory
                  .read(mode, undefined, locale, topics, content, false)
                  .catch((error: unknown) => {
                    onFailure(error);
                    return local;
                  })
              : local;
            if (updated) {
              return updated;
            }
          }
        }
        const recentSince = Date.now() - 30 * 60_000;
        if (
          local &&
          local.items.length >= 20 &&
          local.items.filter(
            (post) => Date.parse(post.createdAt) >= recentSince
          ).length >= 4
        ) {
          return local;
        }
        const selectedDiscovery = explicit ? explicitDiscovery : discovery;
        const selectedInventory = explicit
          ? explicitInventoryStore
          : inventoryStore;
        const retain = async (
          page: Awaited<ReturnType<typeof discovery.read>>,
          startedAt: number
        ) => {
          await selectedInventory?.put(page.items, startedAt).catch(() => null);
          return page;
        };
        const startedAt = Date.now();
        const page = await (refresh
          ? selectedDiscovery.refreshHead(mode, locale, topics, content)
          : selectedDiscovery.read(mode, undefined, locale, topics, content));
        await retain(page, startedAt);
        // Replenish continuation inventory off the viewer's request path.
        if (selectedInventory && !page.partial && page.cursor) {
          void runWarmup(() =>
            warmDiscoveryInventory({
              head: page,
              maxPages: 1,
              read: (cursor) =>
                selectedDiscovery.read(mode, cursor, locale, topics, content),
              retain: (next, began) => selectedInventory.put(next.items, began),
              signal: abort.signal,
              store: new RedisDiscoveryStore(redis, discoveryStoreCapacity),
              watch: { content, explicit, locale, mode, topics },
            })
          ).catch(reportWarmupFailure);
        }
        return page;
      },
      store: new RedisDiscoveryStore(redis, discoveryStoreCapacity),
    });
    const onMessage = (channel: string, raw: string) => {
      if (channel === INVENTORY_EVENTS_CHANNEL) {
        try {
          live.inventoryChanged(JSON.parse(raw));
        } catch {
          // Invalid internal frames cannot trigger a feed read.
        }
        return;
      }
      if (channel === PROTOCOL_INVALIDATIONS_CHANNEL) {
        try {
          const event = JSON.parse(raw) as {
            did?: string;
            origin?: string;
            uri?: string;
            operation?: string;
          };
          if (event.did) {
            const target = event.uri ?? event.did;
            // The publishing coordinator already invalidated client and inventoryStore locally.
            if (event.origin !== invalidationOrigin) {
              client.invalidate(target);
              void inventoryStore?.invalidate(target).catch(() => null);
            }
            explicitClient.invalidate(target);
            advisorySafe.client.invalidate(target);
            advisoryAdult.client.invalidate(target);
            void advisorySafe.scoped?.invalidate(target).catch(() => null);
            void advisoryAdult.scoped?.invalidate(target).catch(() => null);
            void explicitInventoryStore?.invalidate(target).catch(() => null);
          }
        } catch {
          // Malformed notifications cannot invalidate the whole shared cache.
        }
        live.invalidate();
      } else {
        try {
          const watch: unknown = JSON.parse(raw);
          const parsed = discoveryWatchSchema.safeParse(watch);
          if (parsed.success) {
            if (
              watch &&
              typeof watch === "object" &&
              process.env.ASM_MASTODON_READS !== "0" &&
              "federated" in watch &&
              watch.federated === true
            ) {
              mastodonActiveUntil = Date.now() + 180_000;
              if (parsed.data.content === "video") {
                mastodonVideoUntil = mastodonActiveUntil;
              }
              void refreshMastodon();
            }
            if (
              watch &&
              typeof watch === "object" &&
              "mastodonOnly" in watch &&
              watch.mastodonOnly === true
            ) {
              return;
            }
            live.watch(watch);
            if (parsed.data.content !== "all") {
              return;
            }
            live.watch({ ...parsed.data, content: "video" });
            if (parsed.data.mode === "personalized") {
              // Mix fresh arrivals into the same temporary inventory without delaying the ranked reader.
              live.watch({ ...parsed.data, mode: "latest" });
            }
          }
        } catch {
          // Invalid watch hints carry no work.
        }
      }
    };
    // Checkpoints publish on the same Redis connection as their lease and cursor.
    const invalidations =
      state === redis ? subscriber : state.duplicate({ lazyConnect: true });
    const subscriptions = new Map([
      [subscriber, [DISCOVERY_WATCH_CHANNEL, INVENTORY_EVENTS_CHANNEL]],
    ]);
    subscriptions.set(invalidations, [
      ...(subscriptions.get(invalidations) ?? []),
      PROTOCOL_INVALIDATIONS_CHANNEL,
    ]);
    for (const [connection, channels] of subscriptions) {
      connection.on("message", onMessage);
      connection.on("error", () => {
        // The command client reports endpoint availability.
      });
      connection.on("ready", () => {
        void connection.subscribe(...channels).catch(() => {
          // Reconnect resubscribes on ready.
        });
      });
      void connection.connect().catch(() => {
        // The subscriber reconnects in the background.
      });
    }
    const {
      measureTopicSupply,
      externalPostTopics,
      publicAssociationKey,
      publicEvidence,
    } = await import("@asm/protocols/contracts");
    const {
      isFeedPromotion,
      hasRestrictedDiscoveryLabels,
      blueskyMediaIsExplicit,
    } = await import("@asm/protocols/discovery");
    const { createDiscoveryRotation } =
      await import("./discovery/discovery-rotation");
    const refreshQueue = ingestionQueue;
    const inventoryBusy = async () => {
      if (!ingestion || ingestion.pendingCount >= 20) {
        return true;
      }
      if (!refreshQueue) {
        return false;
      }
      const counts = await refreshQueue.queue.getJobCounts(
        "wait",
        "active",
        "delayed"
      );
      return Object.values(counts).reduce((sum, n) => sum + n, 0) >= 8;
    };
    const { createPublicSampler } = await import("./discovery/public-supply");
    const samplePublic =
      config.jetstreamEnabled &&
      inventoryStore &&
      ingestion &&
      hydrationReads &&
      process.env.ASM_PUBLIC_SAMPLING !== "0"
        ? createPublicSampler({
            client: {
              searchPosts: effectiveClient.searchPosts.bind(effectiveClient),
              allowsRecommendations:
                hydrationReads.client.allowsRecommendations,
            },
            redis: publisher,
            inventory: inventoryStore,
            publish: (ids) =>
              publisher.publish(INVENTORY_EVENTS_CHANNEL, JSON.stringify(ids)),
            busy: async () => {
              const upstream = upstreamHealth.snapshot();
              return (
                upstream.limited > 0 ||
                upstream.failed > upstream.succeeded ||
                (await inventoryBusy())
              );
            },
          })
        : undefined;
    const sampleSubjectsForInventory = async () => {
      if (!samplePublic || !ingestion) {
        return;
      }
      const now = Date.now();
      const result = await samplePublic(
        editorial.until > now ? editorial.terms : [],
        ingestion.publicSubjects,
        now
      );
      if (result) {
        logger.info(
          { event: "discovery.public_sample", ...result },
          "Public subject coverage"
        );
      }
    };
    const rotate =
      inventoryStore &&
      ingestion &&
      refreshQueue &&
      process.env.ASM_DISCOVERY_ROTATION !== "0"
        ? createDiscoveryRotation({
            redis: publisher,
            read: () => inventoryStore.read(),
            watched: ingestion.watchedTopics,
            enqueue: refreshQueue.enqueue,
            busy: inventoryBusy,
          })
        : undefined;
    const rotateInventory = async () => {
      const result = await rotate?.();
      if (result) {
        logger.info(
          { event: "discovery.rotation", ...result },
          "Public post rechecks"
        );
      }
    };
    let nextSupplyAt = 0;
    const measureSupply = async () => {
      if (
        !inventoryStore ||
        !(await publisher.set(
          `${publicAssociationKey}:lease`,
          "1",
          "EX",
          55,
          "NX"
        ))
      ) {
        return;
      }
      const inventoryRows = await inventoryStore.read();
      const supply = measureTopicSupply(
        inventoryRows.map((post) => ({
          author: post.author.id,
          topics: publicEvidence(externalPostTopics(post), post.text),
          at: Date.parse(post.createdAt),
          ready:
            !post.replyTo &&
            !isFeedPromotion(post) &&
            !hasRestrictedDiscoveryLabels(post) &&
            !blueskyMediaIsExplicit(post),
        })),
        Date.now()
      );
      const links = supply.index.links();
      await publisher.set(
        publicAssociationKey,
        JSON.stringify(links),
        "EX",
        120
      );
      logger.info(
        {
          event: "discovery.supply",
          protocol: "bluesky",
          stage: "inventory",
          rows: inventoryRows.length,
          topics: supply.topics,
          links: links.length,
          samples: JSON.stringify(supply.samples),
        },
        "Public topic supply"
      );
    };
    let renewPublicWatchAt = 0;
    let workerRoster: RedisConnection | undefined;
    if (config.workerRosterRedisUrl) {
      const { default: Redis } = await import("ioredis");
      workerRoster = new Redis(config.workerRosterRedisUrl, {
        commandTimeout: 1000,
        connectTimeout: 1500,
        disableClientInfo: true,
        enableOfflineQueue: false,
        enableReadyCheck: false,
        lazyConnect: true,
        maxRetriesPerRequest: 0,
        retryStrategy: () => 5000,
      });
      let lastRosterErrorAt = 0;
      workerRoster.on("error", () => {
        if (Date.now() - lastRosterErrorAt >= 30_000) {
          lastRosterErrorAt = Date.now();
          logger.warn(
            { event: "feed.authority.roster_unavailable" },
            "Worker roster unavailable; retaining approved routing"
          );
        }
      });
      void workerRoster.connect().catch(() => {
        // The reader reconnects in the background.
      });
    }
    const discoverWorkers = createWorkerDiscovery({
      configured: config.workers,
      roster: workerRoster,
    });
    const publishFeedHealth = createProtocolFeedPublisher(redis, logger);
    let reporting = false;
    let nextReportAt = 0;
    const report = async () => {
      reporting = true;
      nextReportAt = Date.now() + 10_000;
      try {
        const {
          readNodes,
          hydrationNodes: readyHydrationNodes,
          workers,
        } = await discoverWorkers();
        if (abort.signal.aborted) {
          return;
        }
        hydrationNodes = readyHydrationNodes;
        pool?.updateNodes(readNodes);
        if (publisher.status !== "ready") {
          return;
        }
        const inventoryHealth = await inventoryStore?.health();
        await publishFeedHealth({
          eligiblePostAt: inventoryHealth?.eligiblePostAt ?? null,
          inventoryCount: inventoryHealth?.inventoryCount ?? 0,
          observedAt: Date.now(),
          readyWorkers: workers.length,
          streamConnected: discoveryHealth.connected,
          streamEnabled: config.jetstreamEnabled,
          streamEventAt: discoveryHealth.lastEventAt,
          streamSourceAt: discoveryHealth.lastSourceEventAt,
          upstream: upstreamHealth.snapshot(),
          workers,
        });
      } catch {
        // Expiring snapshots restore independent reads during storage outages.
      } finally {
        reporting = false;
      }
    };
    const timer = setInterval(() => {
      if (!reporting && Date.now() >= nextReportAt) {
        void report();
      }
      if (publisher.status !== "ready") {
        return;
      }
      if (Date.now() >= nextSupplyAt) {
        nextSupplyAt = Date.now() + 60_000;
        void refreshEditorial().catch(() =>
          logger.warn(
            { event: "discovery.editorial.failed" },
            "Edition signal refresh deferred"
          )
        );
        void measureSupply().catch(() =>
          logger.warn(
            { event: "discovery.supply.failed" },
            "Public inventory report deferred"
          )
        );
      }
      if (config.jetstreamEnabled && Date.now() >= renewPublicWatchAt) {
        // Keep an engagement-qualified shared pool warm even without viewer watches.
        live.watch({ locale: "all", mode: "latest", topics: [] });
        renewPublicWatchAt = Date.now() + 60_000;
      }
      if (Date.now() >= nextSavedCheck) {
        nextSavedCheck = Date.now() + 60_000;
        for (const sweep of savedSweeps) {
          void sweep(abort.signal).catch(() => {
            logger.warn(
              { event: "mastodon.reference_check_failed" },
              "Reference check deferred"
            );
          });
        }
      }
      // Cold readers need a verified head before their first watch arrives.
      // The coordinator lease limits each origin to one shared refresh per minute.
      if (
        process.env.ASM_MASTODON_READS !== "0" &&
        (config.jetstreamEnabled || Date.now() < mastodonActiveUntil)
      ) {
        void refreshMastodon();
      }
      void live.tick().catch(() => {
        // A failed reconciliation is retried by the next tick.
      });
      void ingestion?.tick();
      if (samplePublic) {
        void sampleSubjectsForInventory().catch(() =>
          logger.warn(
            { event: "discovery.public_sample.failed" },
            "Public subject refresh deferred"
          )
        );
      }
      if (config.jetstreamEnabled && rotate) {
        void rotateInventory().catch(() =>
          logger.warn(
            { event: "discovery.rotation.failed" },
            "Inventory recheck deferred"
          )
        );
      }
    }, 1000);
    timer.unref();
    stopLive = () => {
      clearInterval(timer);
      live.stop();
      for (const connection of subscriptions.keys()) {
        connection.disconnect();
      }
      workerRoster?.disconnect();
    };
  }
  const { createMastodonResource } =
    await import("./discovery/mastodon-resource");
  const { createLemmyResource } = await import("./discovery/lemmy-resource");
  const app = createProtocolsApp({
    lemmy:
      process.env.ASM_LEMMY_READS !== "0" && redis
        ? createLemmyResource(
            redis,
            cache ? createRedisReadStore(cache) : undefined
          )
        : undefined,
    mastodon:
      process.env.ASM_MASTODON_READS !== "0" && redis && pool
        ? createMastodonResource(redis, pool.fetch)
        : undefined,
    client: effectiveClient,
    discover,
    explicitClient: effectiveExplicitClient,
    explicitDiscover,
    advisoryClient,
    advisoryDiscover:
      (explicit) =>
      (mode, cursor, locale, topics, content, inventoryOnly, expanded) =>
        inventoryOnly
          ? discover(mode, cursor, locale, topics, content, true, expanded)
          : advisoryReader(explicit).read(
              mode,
              cursor,
              locale ?? "",
              topics ?? [],
              content ?? "all",
              expanded
            ),
    health: () => ({
      ...health,
      discovery: config.jetstreamEnabled
        ? {
            connected: discoveryHealth.connected,
            lastEventAt: discoveryHealth.lastEventAt,
            leaseHeld: discoveryHealth.leaseHeld,
            processedEvents: discoveryHealth.processedEvents,
            queued: ingestion?.pendingCount ?? 0,
          }
        : undefined,
      ingestion: ingestionQueue?.status(),
      storageReady: redis
        ? redis.status === "ready" && state?.status === "ready"
        : true,
      workers: pool?.status(),
    }),
    logger,
    search,
    token: config.token,
  });
  try {
    app.listen({ hostname: config.hostname, port: config.port });
    if (
      redis &&
      state &&
      (config.jetstreamEnabled || (config.asmUrl && config.token))
    ) {
      const connection = redis;
      const checkpointRedis = state;
      worker = (async () => {
        const { waitForStorageReady } = await import("./runtime/storage-ready");
        if (!(await waitForStorageReady(connection, abort.signal))) {
          return;
        }
        const { runFollowTracking } =
          await import("./ingestion/follow-tracking");
        const following = runFollowTracking({
          client,
          config,
          health,
          invalidate: (event) => {
            client.invalidate(event?.did);
            explicitClient.invalidate(event?.did);
            advisorySafe.client.invalidate(event?.did);
            advisoryAdult.client.invalidate(event?.did);
          },
          logger,
          redis: connection,
          checkpointRedis,
          signal: abort.signal,
        });
        const publicDiscovery =
          config.jetstreamEnabled && ingestion
            ? (async () => {
                const { RedisCheckpointStore } =
                  await import("./ingestion/checkpoints");
                const { runJetstreamWorker } =
                  await import("./ingestion/worker");
                const streamOptions = {
                  apiKey: config.jetstreamApiKey,
                  dids: [],
                  endpoint: config.endpoint,
                  publicDiscovery: true,
                };
                await runJetstreamWorker({
                  apiKey: config.jetstreamApiKey,
                  health: discoveryHealth,
                  invalidate: () => {
                    // Discovery ingestion publishes only hydrated, policy-checked updates.
                  },
                  logger,
                  processEvent: ingestion.event,
                  signal: abort.signal,
                  store: new RedisCheckpointStore(checkpointRedis, {
                    ...streamOptions,
                    publishInvalidations: false,
                  }),
                  streamOptions,
                });
              })()
            : Promise.resolve();
        await Promise.all([following, publicDiscovery]);
      })();
    }
  } catch (error) {
    abort.abort();
    await stopLive?.();
    closeHydrationReads?.();
    await ingestionQueue?.close();
    client.close();
    explicitClient.close();
    advisorySafe.client.close();
    advisoryAdult.client.close();
    search.close();
    searchClient.close();
    explicitSearchClient.close();
    await app.stop(true);
    await closeRedis?.().catch(() => {
      // The original startup failure takes precedence over Redis cleanup.
    });
    await telemetry.shutdown();
    throw error;
  }
  logger.info(
    {
      event: "protocols.started",
      healthUrl: `http://${config.hostname}:${config.port}/health`,
      jetstreamEnabled: config.jetstreamEnabled,
      port: config.port,
      readWorkers: config.workers.map((node) => node.id),
      readinessUrl: `http://${config.hostname}:${config.port}/ready`,
      readsEnabled: Boolean(config.token),
      trackedAccounts: config.dids.length,
      url: `http://${config.hostname}:${config.port}`,
      version,
    },
    "Protocols service started"
  );
  if (!config.token) {
    logger.warn(
      { event: "protocols.reads_disabled" },
      "Set PROTOCOLS_INTERNAL_TOKEN to enable internal reads; use the dev script for local defaults"
    );
  }
  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping ??= (async () => {
      health.draining = true;
      abort.abort();
      await stopLive?.();
      closeHydrationReads?.();
      await ingestionQueue?.close();
      client.close();
      explicitClient.close();
      advisorySafe.client.close();
      advisoryAdult.client.close();
      search.close();
      searchClient.close();
      explicitSearchClient.close();
      await Promise.race([worker, Bun.sleep(3000)]).catch(() => null);
      await app.stop(true);
      try {
        await closeRedis?.();
      } catch {
        logger.warn(
          { event: "redis.shutdown_failed" },
          "Redis shutdown did not finish cleanly"
        );
      }
      logger.info({ event: "protocols.stopped" }, "Protocols service stopped");
      logger.flush();
      await telemetry.shutdown();
      process.removeListener("SIGTERM", shutdown);
      process.removeListener("SIGINT", shutdown);
    })();
    return stopping;
  };
  const shutdown = async () => {
    const isProduction = process.env.NODE_ENV === "production";
    const shutdownTimeoutMs = isProduction ? 8000 : 2500;
    const forceExitTimer = setTimeout(() => {
      logger.warn(
        { event: "protocols.shutdown_timeout" },
        "Protocols force exiting after timeout"
      );
      process.exit(0);
    }, shutdownTimeoutMs + 500);
    forceExitTimer.unref();

    try {
      await Promise.race([stop(), Bun.sleep(shutdownTimeoutMs)]);
      process.exit(0);
    } catch (error) {
      logger.error({ error }, "protocols shutdown failed");
      process.exit(1);
    }
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  return { app, health, stop };
}

if (import.meta.main) {
  try {
    await startProtocols();
  } catch {
    process.exitCode = 1;
  }
}
