import { setSystemTime } from "bun:test";
import { parseArgs } from "node:util";

import type { ExternalPost } from "@asm/protocols/contracts";
import {
  blueskyMediaIsExplicit,
  defaultNetworkPreferences,
  discoveryContextGap,
  externalNetworkInterestScore,
  externalNetworkPostAllowed,
  externalNetworkPostRecommended,
  feedHistoryStart,
  filterExternalRecommendations,
  hasEstablishedEngagement,
  isDiscoveryColdStart,
  isExternalTrendingPost,
  isFeedPromotion,
  isFreshDiscoveryTimestamp,
  matchesCaptionLanguage,
  mixFeedItems,
} from "@asm/protocols/discovery";
import { spaceRepeatedPrompts } from "@asm/web/src/lib/posts/unique-feed-content";
import {
  boundDiscoveryPage,
  diversifyDiscoverySources,
  explorationBudget,
  scheduleExternalForViewer,
} from "@asm/web/src/lib/protocols/recommendations";

import { cohorts, fixtureSchema, generate, modes } from "./replay-fixtures";
import type { Fixture } from "./replay-fixtures";
import {
  identity,
  mediaLoss,
  readiness,
  reconcile,
  revisionKey,
} from "./replay-inventory";
import type { InventoryRow } from "./replay-inventory";
import { diversify, fuse, observation, retrieve } from "./replay-policies";
import { relativeEvidence } from "./replay-relative";

function materialize(row: InventoryRow, now: number): ExternalPost {
  const { source, id, revision, topic } = row;
  if (source !== "bluesky" && source !== "mastodon")
    throw new Error("Expected a social candidate");
  const text =
    "Field notes from " + row.story + " on #" + topic + " by " + row.actor;
  const url = "https://fixture.invalid/" + source + "/" + id;
  const observed = observation(row, now);
  if (observed.likes === undefined) throw new Error("Missing as-of counters");
  return {
    id: identity(row),
    revision,
    source,
    author: {
      source,
      id: source + ":" + row.actor,
      handle: "fixture.invalid",
      displayName: "Fixture",
      labels: [],
      url,
      upstreamCounts: {},
    },
    createdAt: new Date(row.published).toISOString(),
    indexedAt: new Date(row.discovered).toISOString(),
    labels: [],
    languages: [row.language],
    media: row.format === "text" ? [] : [{ type: row.format, alt: "", url }],
    segments: [{ text }],
    tags: [topic],
    text,
    upstreamCounts: {
      likes: observed.likes,
      replies: 0,
      reposts: 0,
      quotes: 0,
    },
    url,
    countersObservedAt: row.observations
      .filter((sample) => sample.at <= now)
      .toSorted((a, b) => b.at - a.at)[0]?.at,
  };
}

export const policies = [
  "control",
  "rrf",
  "mmr",
  "recent",
  "long",
  "combined",
] as const;
export type Policy = (typeof policies)[number];

export interface ShadowStages {
  fusion?: boolean;
  intent?: boolean;
  relative?: boolean;
  composition?: boolean;
}
interface ShadowOptions {
  stages: ShadowStages;
  reference: Fixture;
  check: () => void;
}
export async function replay(
  input: Fixture,
  policy: Policy = "control",
  shadow?: ShadowOptions
) {
  const f = fixtureSchema.parse(input);
  const { now, cohort, mode } = f;
  const latest = mode === "latest";
  const interests =
    cohort === "cold"
      ? []
      : cohort === "multi" || cohort === "returning"
        ? ["astronomy", "gardening"]
        : ["astronomy"];
  const prefs = defaultNetworkPreferences();
  prefs.avoidedTopics = cohort === "muted" ? ["gardening"] : [];
  const languages = cohort === "multilingual" ? ["en", "fr"] : ["en"];
  const history = cohort === "returning";
  const profile = {
    authorWeights: {},
    negativeTagWeights: {},
    tagWeights: history ? { astronomy: 3 } : { astronomy: 0 },
    sessionTagWeights: { gardening: 0 },
  };
  const cold = isDiscoveryColdStart(interests, profile);
  const current = reconcile(
    f.rows.filter((row) => row.edition === f.edition),
    now
  );
  const excluded = new Set(f.excluded);
  const seen = new Set<string>();
  const notBefore = feedHistoryStart(mode, now);
  const segment = f.semantic;
  const segmentState =
    latest || cohort === "focused" || !interests.length
      ? "not-applicable"
      : !segment
        ? "absent"
        : segment.edition !== f.edition
          ? "stale-edition"
          : segment.at > now || now - segment.at >= 150000
            ? "expired"
            : segment.rows < 32
              ? "sparse"
              : "ready";
  const matched = new Set(segmentState === "ready" ? segment?.matches : []);
  const related = new Set<string>();
  const currentKeys = new Set(Array.from(current.values(), revisionKey));
  const staleMatches = [...matched].filter(
    (key) => !currentKeys.has(key)
  ).length;
  function firstLoss(row: InventoryRow) {
    if (row.discovered > now) return "late";
    if (row.edition !== f.edition) return "stale-edition";
    if (current.get(identity(row)) !== row)
      return seen.has(identity(row)) &&
        current.get(identity(row))?.revision === row.revision
        ? "duplicate"
        : "superseded";
    const invalid = readiness(row, now);
    if (invalid) return invalid;
    if (seen.has(identity(row))) return "duplicate";
    seen.add(identity(row));
    if (f.cursor.includes(identity(row))) return "cursor";
    if (row.source !== "mastodon" && row.source !== "bluesky")
      return "outside-social";
    if (observation(row, now).likes === undefined) return "missing-counters";
    const post = materialize(row, now);
    if (f.hidden.includes(post.id) || f.hidden.includes(post.author.id))
      return "hidden";
    if (!filterExternalRecommendations([post], excluded).length)
      return "feedback";
    if (mode === "trending" && !isExternalTrendingPost(post)) return "trend";
    if (mode === "personalized" && cold && !hasEstablishedEngagement(post))
      return "engagement";
    if (blueskyMediaIsExplicit(post)) return "explicit";
    if (!externalNetworkPostAllowed(post, prefs)) return "scope";
    if (!externalNetworkPostRecommended(post, prefs, interests)) {
      if (row.source !== "mastodon" || !matched.has(revisionKey(row)))
        return "interest";
      const context = { ...post, discoveryContext: { interests, level: 1 } };
      if (!externalNetworkPostRecommended(context, prefs, interests))
        return "interest";
      related.add(post.id);
    }
    if (!matchesCaptionLanguage(post.text, post.languages, languages, () => []))
      return "language";
    if (!isFreshDiscoveryTimestamp(post.createdAt, now, notBefore))
      return "age";
    if (discoveryContextGap(post)) return "context";
    if (isFeedPromotion(post)) return "promotion";
    if (f.suppressed.includes(post.id)) return "suppressed";
    return mediaLoss(row, now);
  }
  const decisions = f.rows.map((row, index) => ({
    index,
    key: revisionKey(row),
    loss: firstLoss(row),
  }));
  const eligible = f.rows.filter((_, i) => decisions[i].loss === null);
  const index = new Map(eligible.map((row) => [identity(row), row]));
  const posts = eligible.map((row) => materialize(row, now));
  const primary = posts.filter((post) => post.source === "bluesky");
  const budget = Math.min(50, eligible.length);
  const evidenceNames = [
    "semantic",
    "relationship",
    "lexical",
    "long",
    "recent",
    "fresh",
    "momentum",
    "unseen",
  ] as const;
  const lists = [
    retrieve(
      eligible,
      "semantic",
      (row) => (related.has(identity(row)) ? 1 : null),
      budget
    ),
    retrieve(
      eligible,
      "relationship",
      (row) => (f.followed.includes(row.source + ":" + row.actor) ? 1 : null),
      budget
    ),
    retrieve(
      eligible,
      "lexical",
      (row) => externalNetworkInterestScore(materialize(row, now), interests),
      budget
    ),
    retrieve(
      eligible,
      "long",
      (row) => (history && row.topic === "astronomy" ? 1 : null),
      budget
    ),
    retrieve(
      eligible,
      "recent",
      (row) => (history && row.topic === "gardening" ? 1 : null),
      budget
    ),
    retrieve(
      eligible,
      "fresh",
      (row) => 1 / (1 + (now - row.published) / 3600000),
      budget
    ),
    retrieve(eligible, "momentum", (row) => observation(row, now).pace, budget),
    retrieve(
      eligible,
      "unseen",
      (row) =>
        f.visibleStories && !f.visibleStories.includes(row.story) ? 1 : null,
      budget
    ),
  ];
  const fused = fuse(lists, f.edition, budget);
  const contributions = lists.map((hits, i) => {
    const evidence = evidenceNames[i];
    const ablated = new Map(
      fuse(
        lists.filter((_, j) => i !== j),
        f.edition,
        budget
      )
    );
    return {
      evidence,
      returned: hits.length,
      unique: hits.filter(
        (hit) =>
          !lists.some(
            (other, j) =>
              i !== j && other.some((candidate) => candidate.key === hit.key)
          )
      ).length,
      displaced: fused.filter(([key]) => !ablated.has(key)).length,
    };
  });
  const experiment = mode === "personalized" ? shadow : undefined;
  const effective = latest || mode === "trending" ? "control" : policy;
  experiment?.check();
  if (
    history &&
    (effective === "combined" ||
      effective === "recent" ||
      experiment?.stages.intent)
  )
    profile.sessionTagWeights.gardening = 2;
  if (effective === "recent") profile.tagWeights.astronomy = 0;
  let fallback = "local";
  const ranked = latest
    ? posts.toSorted(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
      )
    : await scheduleExternalForViewer(
        posts,
        profile,
        {
          now,
          mode,
          interests,
          followedAuthors: new Set(f.followed),
          allowExploration: related.size > 0,
          primaryIds: new Set(primary.map((post) => post.id)),
          recentlyServed: new Set(f.served),
        },
        () => {
          fallback = f.ranker;
          return Promise.resolve(f.ranker === "invalid" ? [0, 0] : null);
        }
      );
  const controlOrder = latest
    ? ranked
    : diversifyDiscoverySources(ranked, new Set(), now);
  const score = new Map(fused);
  let order =
    effective === "rrf" || experiment?.stages.fusion
      ? controlOrder.toSorted(
          (a, b) =>
            (score.get(b.id + ":" + b.revision) ?? 0) -
            (score.get(a.id + ":" + a.revision) ?? 0)
        )
      : effective === "mmr"
        ? diversify(
            ranked.map((post) => index.get(post.id)!),
            0.3
          ).map((row) => materialize(row, now))
        : controlOrder;
  if (experiment?.stages.relative) {
    const { reference } = experiment;
    order = order
      .map((post, rank) => {
        experiment.check();
        const row = index.get(post.id)!;
        const evidence = relativeEvidence(
          reference.rows,
          reference.now,
          row,
          now
        );
        return {
          post,
          adjusted:
            rank -
            (evidence?.count?.contribution ?? 0) -
            (evidence?.momentum?.contribution ?? 0),
        };
      })
      .toSorted((a, b) => a.adjusted - b.adjusted)
      .map((entry) => entry.post);
  }
  if (experiment?.stages.composition) {
    experiment.check();
    const byId = new Map(order.map((post) => [post.id, post]));
    order = diversify(
      order.map((post) => index.get(post.id)!),
      0.3
    ).map((row) => byId.get(identity(row))!);
  }
  experiment?.check();
  const page = boundDiscoveryPage(
    order,
    primary,
    related,
    latest && !f.partial,
    related.size
      ? explorationBudget(
          profile,
          eligible
            .filter((row) => related.has(identity(row)))
            .map((row) => row.topic)
        )
      : 0,
    20
  );
  const selected = latest
    ? page.items
    : spaceRepeatedPrompts(page.items, (post) => post.text);
  const mixed = mixFeedItems([], selected, {
    id: () => "",
    createdAt: () => "",
    latest,
    source: "all",
  });
  const ids = selected.map((post) => post.id);
  const head = ids.slice(0, 20).map((id) => index.get(id)!);
  const stories = new Set(head.map((row) => row.story));
  const shares = Array.from(
    new Set(head.map((row) => row.source)),
    (source) => head.filter((row) => row.source === source).length / head.length
  );
  const ages = head.map((row) => now - row.published).toSorted((a, b) => a - b);
  const losses: Record<string, number> = {};
  for (const { loss } of decisions)
    if (loss) losses[loss] = (losses[loss] ?? 0) + 1;
  return {
    version: 1,
    cohort,
    mode,
    edition: f.edition,
    effective: experiment ? "shadow" : effective,
    ...(experiment ? { stagesEnabled: { ...experiment.stages } } : {}),
    fallback: latest ? "chronological" : fallback,
    losses,
    decisions,
    stages: {
      input: f.rows.length,
      distinctRevisions: new Set(decisions.map((d) => d.key)).size,
      distinctStories: new Set(f.rows.map((row) => row.story)).size,
      reviewInput: decisions.filter(
        (d) =>
          !d.loss ||
          [
            "pending",
            "unknown",
            "mismatch",
            "expired-verdict",
            "denied",
            "not-admitted",
            "transient",
            "permanent",
          ].includes(d.loss)
      ).length,
      eligible: eligible.length,
      ranked: ranked.length,
      selected: ids.length,
      merged: mixed.length,
      rendered: null,
      qualified: null,
      attributed: null,
    },
    metrics: {
      size: head.length,
      stories: stories.size,
      effectiveSources: head.length
        ? Math.exp(-shares.reduce((sum, p) => sum + p * Math.log(p), 0))
        : null,
      medianAgeMs: ages[Math.floor(ages.length / 2)] ?? null,
      authors: new Set(head.map((row) => row.source + ":" + row.actor)).size,
      repeated: head.length - stories.size,
      unseen: f.visibleStories
        ? [...stories].filter((story) => !f.visibleStories?.includes(story))
            .length
        : null,
      unjudged: head.length,
      relevantUnseen: null,
    },
    ids,
    cursor: [...f.cursor, ...ids],
    deferred: page.deferred.map((post) => post.id),
    ranked: ranked.map((post) => post.id),
    merged: mixed.map((item) => item.id),
    semantic: {
      state: segmentState,
      matched: matched.size,
      stale: staleMatches,
      incrementalEligible: eligible.filter((row) => related.has(identity(row)))
        .length,
      delivered: ids.filter((id) => related.has(id)).length,
    },
    contributions,
  };
}

export async function compare(f: Fixture, policy: Policy) {
  const control = await replay(f);
  const variant = policy === "control" ? control : await replay(f, policy);
  const diff = [...new Set([...control.ids, ...variant.ids])].flatMap((id) => {
    const before = control.ids.indexOf(id) + 1;
    const after = variant.ids.indexOf(id) + 1;
    return before === after
      ? []
      : [
          {
            id,
            before: before || null,
            after: after || null,
            reason: variant.effective,
          },
        ];
  });
  return { control, variant, diff };
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      fixture: { type: "string" },
      seed: { type: "string", default: "7" },
      policy: { type: "string", default: "control" },
      holdout: { type: "boolean" },
      summary: { type: "boolean" },
      emit: { type: "boolean" },
    },
  });
  const seed = Number(values.seed);
  const policy = policies.find((name) => name === values.policy);
  if (!policy || !Number.isSafeInteger(seed) || seed < 0 || seed > 1000000)
    throw new Error("Invalid policy or seed");
  const fixtures = values.fixture
    ? [fixtureSchema.parse(await Bun.file(values.fixture).json())]
    : cohorts.flatMap((cohort) =>
        modes.map((mode) =>
          generate(cohort, mode, seed, values.holdout ? "holdout" : "tune")
        )
      );
  if (values.emit) console.log(JSON.stringify(fixtures[0], null, 2));
  else {
    const reports = [];
    for (const fixture of fixtures) {
      setSystemTime(fixture.now);
      // Keep the process clock and candidate order identical for each pair.
      // oxlint-disable-next-line no-await-in-loop
      const report = await compare(fixture, policy);
      const { mode, cohort, stages, losses, metrics } = report.control;
      reports.push(
        values.summary
          ? {
              mode,
              cohort,
              stages,
              losses,
              metrics,
              alternative: report.variant.metrics,
              changed: report.diff.length,
            }
          : report
      );
    }
    console.log(JSON.stringify(reports, null, 2));
  }
}
