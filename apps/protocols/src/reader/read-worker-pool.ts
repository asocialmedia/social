// Each read makes at most two sequential attempts within the caller's existing deadline.
// oxlint-disable no-await-in-loop
import { createHash } from "node:crypto";

import { isBlueskyEndpoint404 } from "@asm/protocols/bluesky";
import {
  abortable,
  readJsonBounded,
  retryAfterMs,
} from "@asm/protocols/discovery";
import { context, metrics, propagation } from "@opentelemetry/api";

import type { ProtocolLogger } from "../runtime/observability";
import { fetchMastodon } from "./mastodon-read";
import { mastodonSubjectPages, subjectDepthHeader } from "./mastodon-subjects";
import type { ReadWorkerNode } from "./read-worker-config";
import {
  createGeneratorBackoff,
  publicReadOperation,
  publicReadHeaders,
  publicReadRateLimitScope,
  publicReadTarget,
} from "./read-worker-policy";

type PublicFetch = (url: string, init: RequestInit) => Promise<Response>;

function readResourceKey(target: URL, operation: string, search: boolean) {
  if (search) {
    return `${operation}:${target.searchParams}`;
  }
  // A single slow tag should not block every topic on the same seed. Only
  // the current public schedule gets separate keys. Origin throttles still win.
  const subject = mastodonSubjectPages(target);
  if (subject) {
    return subject.legacy;
  }
  const feed = target.searchParams.get("feed");
  if (target.pathname === "/xrpc/app.bsky.feed.getFeed" && feed) {
    return `${operation}:${feed}`;
  }
  if (
    target.pathname === "/xrpc/app.bsky.actor.getProfile" ||
    target.pathname === "/xrpc/app.bsky.feed.getPosts" ||
    target.pathname === "/xrpc/com.atproto.repo.getRecord"
  ) {
    const parameters = new URLSearchParams(target.searchParams);
    parameters.sort();
    const digest = createHash("sha256")
      .update(parameters.toString())
      .digest("hex");
    return `${operation}:${digest}`;
  }
  return operation;
}

const createNode = (node: ReadWorkerNode, now: () => number) => ({
  ...node,
  active: 0,
  activeMastodon: 0,
  blocked: new Map<string, number>(),
  busy: new Map<string, number>(),
  blockedSearches: new Map<string, number>(),
  routeCost: new Map<string, { at: number; cost: number }>(),
  slowOrigins: new Map<
    string,
    { at: number; operations: Set<string>; resources: Set<string> }
  >(),
  slowSubjects: new Map<string, { resources: Set<string>; at: number }>(),
  deniedSearches: new Map<string, { resources: Set<string>; at: number }>(),
  generatorBackoff: createGeneratorBackoff(now),
  operationFailures: new Map<string, { count: number; at: number }>(),
  rateLimited: new Map<string, number>(),
  recovering: new Set<string>(),
  transportFailures: 0,
});

export function createReadWorkerPool(options: {
  nodes: ReadWorkerNode[];
  logger: ProtocolLogger;
  fetch?: PublicFetch;
  now?: () => number;
  timeoutMs?: number;
  requestTimeoutMs?: number;
  localReserveMs?: number;
}) {
  const fetcher = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const local = createNode({ id: "local", token: "", url: "" }, now);
  let nodes = [local, ...options.nodes.map((node) => createNode(node, now))];
  const meter = metrics.getMeter("asm-protocols");
  const requests = meter.createCounter("asm.protocols.worker.requests");
  const duration = meter.createHistogram("asm.protocols.worker.duration", {
    unit: "ms",
  });
  const reportedFailures = new Map<
    string,
    { at: number; suppressed: number }
  >();
  const block = (blocked: Map<string, number>, key: string, delay: number) => {
    for (const [entry, until] of blocked) {
      if (until <= now()) {
        blocked.delete(entry);
      }
    }
    if (blocked.size >= 512 && !blocked.has(key)) {
      blocked.delete(blocked.keys().next().value ?? "");
    }
    const until = Math.max(blocked.get(key) ?? 0, now() + delay);
    blocked.set(key, until);
    return until;
  };
  const failureDelay = (node: typeof local, failureKey: string) => {
    for (const [key, failure] of node.operationFailures) {
      if (now() - failure.at > 5 * 60_000) {
        node.operationFailures.delete(key);
      }
    }
    const failures = (node.operationFailures.get(failureKey)?.count ?? 0) + 1;
    if (
      node.operationFailures.size >= 512 &&
      !node.operationFailures.has(failureKey)
    ) {
      node.operationFailures.delete(
        node.operationFailures.keys().next().value ?? ""
      );
    }
    node.operationFailures.set(failureKey, {
      at: now(),
      count: failures,
    });
    return Math.min(120_000, 10_000 * 2 ** Math.min(failures - 1, 4));
  };
  let next = 0;
  const read = async (raw: string, init: RequestInit, inventory: boolean) => {
    const target = publicReadTarget(raw);
    if (
      !target ||
      (init.method && init.method !== "GET") ||
      init.body ||
      new Headers(init.headers).has("authorization")
    ) {
      throw new Error("Only unauthenticated public reads may use read workers");
    }
    const readNodes = nodes;
    const attempted = new Set<string>();
    const readBudget = options.requestTimeoutMs ?? 2500;
    // Only the background inventory has separate sampling and verification
    // deadlines. Give local verification room after the remote hop. The caller
    // signal still cancels all work at the enclosing phase deadline.
    const recovery = inventory && !target.pathname.startsWith("/xrpc/");
    const budget = recovery
      ? Math.max(
          readBudget,
          Math.min(5000, readBudget + (options.timeoutMs ?? 1800))
        )
      : readBudget;
    const deadline = now() + budget;
    const search =
      target.pathname === "/xrpc/app.bsky.feed.searchPosts" ||
      target.pathname === "/xrpc/app.bsky.feed.searchPostsV2";
    const mastodon = !target.pathname.startsWith("/xrpc/");
    const operation = publicReadOperation(target);
    const interactiveMastodon =
      operation === "mastodon.status" ||
      operation === "mastodon.context" ||
      operation === "mastodon.posts" ||
      operation === "mastodon.account" ||
      operation === "mastodon.accountById";
    // Keep two local reads for profiles and threads, even with all origins refreshing.
    const localMastodonLimit = interactiveMastodon ? 8 : 6;
    const operationKey = mastodon
      ? `${target.origin}/${operation}`
      : `${target.origin}${target.pathname}`;
    const resource = readResourceKey(target, operationKey, search);
    const rateLimitScope = publicReadRateLimitScope(target);
    const scheduledSubject =
      mastodon && operation === "mastodon.tag" && operationKey !== resource;
    const sampling =
      scheduledSubject ||
      [
        "mastodon.trends",
        "mastodon.tags",
        "mastodon.public",
        "mastodon.clips",
      ].includes(operation);
    const sampler = `${target.origin}/sampling`;
    // Share evidence between scheduled subjects without retaining their names or IDs.
    // A batch verification has a different payload and must learn its own route.
    const route =
      sampling || operation === "mastodon.batch" ? operationKey : "";
    const routeCost = (node: typeof local) => {
      const sample = node.routeCost.get(route);
      if (!sample) {
        return 0;
      }
      return sample.cost * Math.max(0, 1 - (now() - sample.at) / 120_000);
    };
    const observeRoute = (node: typeof local, cost: number) => {
      if (!route) {
        return;
      }
      const previous = routeCost(node);
      if (node.routeCost.size >= 256 && !node.routeCost.has(route)) {
        node.routeCost.delete(node.routeCost.keys().next().value ?? "");
      }
      node.routeCost.set(route, {
        at: now(),
        cost: cost >= previous ? cost : (previous + cost * 3) / 4,
      });
    };
    const recordSlowRead = (node: typeof local) => {
      observeRoute(node, 1);
      if (sampling && (node.blocked.get(sampler) ?? 0) <= now()) {
        for (const [key, sample] of node.slowOrigins) {
          if (now() - sample.at >= 30_000) {
            node.slowOrigins.delete(key);
          }
        }
        const old = node.slowOrigins.get(sampler);
        const window =
          old && now() - old.at < 30_000
            ? old
            : {
                at: now(),
                operations: new Set<string>(),
                resources: new Set<string>(),
              };
        window.operations.add(operation);
        window.resources.add(resource);
        node.slowOrigins.set(sampler, window);
        // Only pause background reads on the affected route after independent failures.
        if (
          node.recovering.has(sampler) ||
          (window.operations.size >= 2 && window.resources.size >= 3)
        ) {
          const delay = failureDelay(node, sampler);
          block(node.blocked, sampler, delay);
          node.slowOrigins.delete(sampler);
          options.logger.info(
            {
              event: "worker.sampling.pause",
              origin: target.origin,
              worker: node.id,
              delay,
            },
            "Pausing slow background reads"
          );
        }
      }
      if (!scheduledSubject) {
        return;
      }
      // A single cold subject only penalizes that URL. Consecutive failures
      // across different subjects are evidence about this route to the origin.
      const previous = node.slowSubjects.get(operationKey);
      const window =
        previous && now() - previous.at < 30_000
          ? previous
          : { at: now(), resources: new Set<string>() };
      window.resources.add(resource);
      node.slowSubjects.set(operationKey, window);
      if (window.resources.size >= 3) {
        block(node.blocked, operationKey, failureDelay(node, operationKey));
        node.slowSubjects.delete(operationKey);
      }
    };
    let pauseMs = 1000;
    let lastStatus = 503;
    let lastFailure: Response | undefined;
    const attemptFailures: {
      fields: Record<string, unknown>;
      message: string;
    }[] = [];
    const reportFailures = (recovered: boolean) => {
      for (const failure of attemptFailures) {
        const {
          node,
          operation: failedOperation,
          status,
          reason,
        } = failure.fields;
        const key = JSON.stringify([node, failedOperation, status, reason]);
        const previous = reportedFailures.get(key);
        if (recovered || (previous && now() - previous.at < 30_000)) {
          if (!recovered && previous) {
            previous.suppressed += 1;
          }
          options.logger.debug(
            { ...failure.fields, recovered },
            failure.message
          );
          continue;
        }
        if (reportedFailures.size >= 256 && !previous) {
          reportedFailures.delete(reportedFailures.keys().next().value ?? "");
        }
        reportedFailures.set(key, { at: now(), suppressed: 0 });
        options.logger.warn(
          {
            ...failure.fields,
            recovered,
            suppressed: previous?.suppressed ?? 0,
          },
          failure.message
        );
      }
    };
    const available = (candidate: (typeof readNodes)[number]) =>
      !attempted.has(candidate.id) &&
      (!mastodon ||
        (candidate.url
          ? candidate.active < Math.max(1, (candidate.capacity ?? 8) - 2)
          : candidate.activeMastodon < localMastodonLimit)) &&
      candidate.active < (candidate.url ? (candidate.capacity ?? 8) : 256) &&
      candidate.generatorBackoff.remaining(target) === 0 &&
      (candidate.blocked.get(target.origin) ?? 0) <= now() &&
      (candidate.busy.get(operationKey) ?? 0) <= now() &&
      (candidate.blocked.get(operationKey) ?? 0) <= now() &&
      ((search ? candidate.blockedSearches : candidate.blocked).get(resource) ??
        0) <= now() &&
      (!sampling ||
        ((candidate.blocked.get(sampler) ?? 0) <= now() &&
          !candidate.recovering.has(sampler))) &&
      !candidate.recovering.has(operationKey) &&
      !candidate.recovering.has(resource);
    for (
      let attempt = 0;
      attempt < Math.min(2, readNodes.length);
      attempt += 1
    ) {
      init.signal?.throwIfAborted();
      const remainingMs = deadline - now();
      if (remainingMs <= 0) {
        break;
      }
      const ordered = [...readNodes.slice(next), ...readNodes.slice(0, next)];
      const pressure = (candidate: typeof local) => {
        const slow = candidate.slowSubjects.get(operationKey);
        const penalty =
          scheduledSubject && slow && now() - slow.at < 30_000
            ? slow.resources.size
            : 0;
        return (
          candidate.active / (candidate.capacity ?? 8) +
          penalty +
          routeCost(candidate)
        );
      };
      const node =
        (attempt > 0
          ? readNodes.find(
              (candidate) => !candidate.url && available(candidate)
            )
          : undefined) ??
        ordered
          .filter(available)
          .toSorted((a, b) => pressure(a) - pressure(b))[0];
      if (!node) {
        break;
      }
      // A remote-first read must leave a usable local attempt inside the caller's budget.
      const reserveMs =
        attempt === 0 &&
        node.url &&
        readNodes.some((candidate) => !candidate.url && available(candidate))
          ? (options.localReserveMs ?? 1300)
          : 0;
      const attemptTimeoutMs = Math.max(
        1,
        Math.min(
          node.url ? (options.timeoutMs ?? 1800) : remainingMs,
          remainingMs - reserveMs
        )
      );
      next = (readNodes.indexOf(node) + 1) % readNodes.length;
      attempted.add(node.id);
      node.active += 1;
      if (mastodon) {
        node.activeMastodon += 1;
      }
      if (sampling && node.operationFailures.has(sampler)) {
        node.recovering.add(sampler);
      }
      if (node.operationFailures.has(operationKey)) {
        node.recovering.add(operationKey);
      }
      if (node.operationFailures.has(resource)) {
        node.recovering.add(resource);
      }
      const startedAt = now();
      const signal = AbortSignal.any([
        ...(init.signal ? [init.signal] : []),
        AbortSignal.timeout(attemptTimeoutMs),
      ]);
      const attributes = {
        node: node.id,
        operation,
        upstream: target.hostname,
      };
      try {
        const headers = publicReadHeaders(mastodon ? undefined : init.headers);
        const subject = mastodonSubjectPages(target);
        const smallerPage = recovery && attempt > 0 && subject?.full === raw;
        let url = smallerPage ? subject.legacy : raw;
        if (node.url) {
          // Older readers recognize the 20-row target and ignore the hint.
          // Upgraded readers reconstruct the approved 40-row target locally.
          if (subject?.full === url) {
            url = subject.legacy;
            headers.set(subjectDepthHeader, "40");
          }
          // A legacy reader can return the standard local page. The coordinator
          // applies the clip filter and verifies each selected status separately.
          if (
            mastodon &&
            target.pathname.startsWith("/api/v1/timelines/tag/") &&
            target.searchParams.get("only_media") === "true"
          ) {
            url = raw.replace("&only_media=true&limit=40", "&limit=20");
          }
          url = `${node.url}/v1/worker/read?${new URLSearchParams({ url })}`;
          headers.set("authorization", `Bearer ${node.token}`);
          headers.set("x-asm-worker-envelope", "1");
          if (mastodon) {
            headers.set("x-asm-workload", "backfill");
          }
          propagation.inject(context.active(), headers, {
            set: (carrier, key, value) => carrier.set(key, value),
          });
        }
        const dispatch =
          mastodon && !node.url && !options.fetch ? fetchMastodon : fetcher;
        const response = await abortable(
          dispatch(url, {
            cache: "no-store",
            headers,
            method: "GET",
            redirect: "error",
            signal,
          }),
          signal
        );
        const trusted =
          !node.url || response.headers.get("x-asm-read-worker") === "1";
        const suppliedStatus = response.headers.get("x-asm-upstream-status");
        const upstreamStatus =
          node.url &&
          trusted &&
          suppliedStatus &&
          /^[45]\d{2}$/.test(suppliedStatus)
            ? Number(suppliedStatus)
            : response.status;
        const workerAuthFailure = Boolean(
          node.url && trusted && response.status === 401 && !suppliedStatus
        );
        if (trusted) {
          node.transportFailures = 0;
        }
        lastStatus = trusted ? upstreamStatus : 503;
        requests.add(1, { ...attributes, status: lastStatus });
        if (
          !trusted ||
          upstreamStatus === 429 ||
          upstreamStatus === 408 ||
          (upstreamStatus === 404 && isBlueskyEndpoint404(target)) ||
          upstreamStatus >= 500 ||
          upstreamStatus === 403 ||
          workerAuthFailure
        ) {
          let defaultPauseMs = 10_000;
          if (upstreamStatus === 403) {
            defaultPauseMs = 300_000;
          } else if (upstreamStatus === 429) {
            defaultPauseMs = mastodon ? 300_000 : 30_000;
          }
          pauseMs =
            retryAfterMs(response.headers.get("retry-after"), now()) ??
            defaultPauseMs;
          const workerBusy =
            trusted &&
            upstreamStatus === 503 &&
            (response.headers.get("x-asm-worker-busy") === "1" ||
              (node.url && !suppliedStatus && response.status === 503));
          if (
            trusted &&
            !workerBusy &&
            upstreamStatus >= 500 &&
            target.pathname === "/xrpc/app.bsky.feed.getFeed" &&
            target.searchParams.has("feed")
          ) {
            pauseMs = Math.max(pauseMs, failureDelay(node, resource));
          }
          let cooldownKey = workerBusy || !trusted ? operationKey : resource;
          if (upstreamStatus === 429) {
            cooldownKey = rateLimitScope;
            node.generatorBackoff.record(target, pauseMs);
            pauseMs = Math.max(
              pauseMs,
              node.generatorBackoff.remaining(target)
            );
            block(node.rateLimited, cooldownKey, pauseMs);
          } else if (workerAuthFailure) {
            cooldownKey = target.origin;
          } else if (upstreamStatus === 403 && !search) {
            cooldownKey = operationKey;
          }
          // A denied opaque cursor says nothing about fresh heads or date-window searches.
          if (
            upstreamStatus === 403 &&
            search &&
            !target.searchParams.has("cursor")
          ) {
            const previous = node.deniedSearches.get(operationKey);
            const window =
              previous && now() - previous.at < 30_000
                ? previous
                : { at: now(), resources: new Set<string>() };
            window.resources.add(resource);
            node.deniedSearches.set(operationKey, window);
            if (window.resources.size >= 3) {
              cooldownKey = operationKey;
            }
          }
          const upstreamBlocks =
            search && cooldownKey === resource
              ? node.blockedSearches
              : node.blocked;
          const blockedUntil = block(
            workerBusy ? node.busy : upstreamBlocks,
            cooldownKey,
            pauseMs
          );
          pauseMs = Math.max(pauseMs, blockedUntil - now());
          if (
            trusted &&
            !workerBusy &&
            [408, 502, 504].includes(upstreamStatus)
          ) {
            recordSlowRead(node);
          }
          if (trusted) {
            const body = await readJsonBounded(
              response,
              2 * 1024 * 1024,
              signal
            ).catch(() => ({ error: "UpstreamUnavailable" }));
            lastFailure = Response.json(body, {
              headers: {
                "retry-after": String(Math.ceil(pauseMs / 1000)),
                ...(workerBusy ? { "x-asm-worker-busy": "1" } : {}),
              },
              status: upstreamStatus,
            });
          } else {
            await response.body?.cancel();
          }
          // An origin throttle applies across all replicas, including the local fallback.
          if (mastodon && trusted && upstreamStatus === 429 && lastFailure) {
            for (const peer of readNodes) {
              block(peer.rateLimited, target.origin, pauseMs);
              block(peer.blocked, target.origin, pauseMs);
            }
            return lastFailure;
          }
          const failure = {
            fields: {
              ...attributes,
              event: "worker.cooldown",
              retryAfterMs: pauseMs,
              status: lastStatus,
            },
            message: "Protocol read worker paused; trying available capacity",
          };
          if (upstreamStatus === 403) {
            options.logger.debug(failure.fields, failure.message);
          } else {
            attemptFailures.push(failure);
          }
          continue;
        }
        const body = await readJsonBounded(
          response,
          2 * 1024 * 1024,
          signal
        ).catch((error: unknown) => {
          if (response.ok) {
            throw error;
          }
          return { error: "UpstreamRejected" };
        });
        if (response.ok && route) {
          // Penalize reads that used most of their time slice. Leave equally
          // healthy workers in rotation and re-probe idle paths after decay.
          const fraction = (now() - startedAt) / attemptTimeoutMs;
          observeRoute(node, Math.min(1, Math.max(0, fraction - 0.25)));
        }
        if (sampling) {
          node.slowOrigins.delete(sampler);
          node.operationFailures.delete(sampler);
        }
        node.slowSubjects.delete(operationKey);
        node.operationFailures.delete(operationKey);
        node.operationFailures.delete(resource);
        node.deniedSearches.delete(operationKey);
        reportFailures(true);
        return Response.json(body, { status: upstreamStatus });
      } catch (error) {
        init.signal?.throwIfAborted();
        const timedOut =
          signal.aborted &&
          signal.reason instanceof Error &&
          signal.reason.name === "TimeoutError";
        // Keep slow public lookups scoped to the resource while transport failures pause the operation.
        if (timedOut) {
          recordSlowRead(node);
        }
        const resourceTimeout = timedOut && !search;
        const failureKey = resourceTimeout ? resource : operationKey;
        if (!timedOut) {
          node.transportFailures += 1;
        }
        const operationPauseMs = failureDelay(node, failureKey);
        block(node.blocked, failureKey, operationPauseMs);
        if (node.url && node.transportFailures >= 3) {
          block(node.blocked, target.origin, 30_000);
        }
        requests.add(1, { ...attributes, status: 0 });
        let reason = error instanceof Error ? error.name : "unknown";
        if (timedOut) {
          reason = "TimeoutError";
        }
        attemptFailures.push({
          fields: {
            ...attributes,
            event: "worker.unavailable",
            reason,
            retryAfterMs: operationPauseMs,
            timeoutMs: attemptTimeoutMs,
            elapsedMs: now() - startedAt,
            attempt: attempt + 1,
          },
          message:
            "Protocol read worker unavailable; trying available capacity",
        });
      } finally {
        node.active -= 1;
        if (mastodon) {
          node.activeMastodon -= 1;
        }
        if (sampling) {
          node.recovering.delete(sampler);
        }
        node.recovering.delete(operationKey);
        node.recovering.delete(resource);
        duration.record(now() - startedAt, attributes);
      }
    }
    reportFailures(false);
    if (lastFailure) {
      return lastFailure;
    }
    const remaining = readNodes
      .map((node) =>
        Math.max(
          node.generatorBackoff.remaining(target),
          (node.blocked.get(target.origin) ?? 0) - now(),
          (node.blocked.get(operationKey) ?? 0) - now(),
          (node.busy.get(operationKey) ?? 0) - now(),
          ((search ? node.blockedSearches : node.blocked).get(resource) ?? 0) -
            now()
        )
      )
      .filter((value) => value > 0);
    if (remaining.length) {
      pauseMs = Math.min(...remaining);
    }
    return Response.json(
      { error: "ReadCapacityUnavailable" },
      {
        headers: {
          ...(attempted.size === 0 &&
          (!remaining.length ||
            readNodes.some(
              (node) => (node.busy.get(operationKey) ?? 0) > now()
            ))
            ? { "x-asm-worker-busy": "1" }
            : {}),
          "retry-after": String(Math.max(1, Math.ceil(pauseMs / 1000))),
        },
        status:
          lastStatus === 429 ||
          readNodes.every(
            (node) =>
              Math.max(
                node.generatorBackoff.remaining(target),
                (node.rateLimited.get(rateLimitScope) ?? 0) - now(),
                (node.rateLimited.get(target.origin) ?? 0) - now()
              ) > 0
          )
            ? 429
            : 503,
      }
    );
  };
  return {
    fetch: (raw: string, init: RequestInit) => read(raw, init, false),
    fetchInventory: (raw: string, init: RequestInit) => read(raw, init, true),
    status: () =>
      nodes.map((node) => ({
        active: node.active,
        cooldowns: Object.fromEntries(node.blocked),
        id: node.id,
      })),
    updateNodes(configured: ReadWorkerNode[]) {
      nodes = [
        local,
        ...configured.map((node) => {
          const state =
            nodes.find(
              (current) =>
                current.id === node.id &&
                current.url === node.url &&
                current.token === node.token
            ) ?? createNode(node, now);
          state.capacity = node.capacity;
          return state;
        }),
      ];
    },
  };
}
