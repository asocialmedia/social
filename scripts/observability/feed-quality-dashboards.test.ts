import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import dashboard from "./dashboards/feed-quality.json";
import feedFreshnessSql from "./sql/feed-freshness.sql" with { type: "text" };
import feedLatencySql from "./sql/feed-latency.sql" with { type: "text" };
import feedRefreshFailuresSql from "./sql/feed-refresh-failures.sql" with { type: "text" };
import mediaLogsInsertSql from "./sql/fixtures/feed-media-logs-insert.sql" with { type: "text" };
import mediaLogsSchemaSql from "./sql/fixtures/feed-media-logs-schema.sql" with { type: "text" };
import webLogsInsertSql from "./sql/fixtures/feed-web-logs-insert.sql" with { type: "text" };
import webLogsSchemaSql from "./sql/fixtures/feed-web-logs-schema.sql" with { type: "text" };
import webMetricsInsertSql from "./sql/fixtures/feed-web-metrics-insert.sql" with { type: "text" };
import webMetricsSchemaSql from "./sql/fixtures/feed-web-metrics-schema.sql" with { type: "text" };
import mediaPipelineHealthSql from "./sql/media-pipeline-health.sql" with { type: "text" };
import protocolsDegradedSql from "./sql/protocols-degraded.sql" with { type: "text" };

const sqlFiles = {
  "scripts/observability/sql/feed-freshness.sql": feedFreshnessSql,
  "scripts/observability/sql/feed-latency.sql": feedLatencySql,
  "scripts/observability/sql/feed-refresh-failures.sql": feedRefreshFailuresSql,
  "scripts/observability/sql/media-pipeline-health.sql": mediaPipelineHealthSql,
  "scripts/observability/sql/protocols-degraded.sql": protocolsDegradedSql,
};

test("feed quality dashboard panels stay aligned with SQL files", () => {
  expect(dashboard.version).toBe(2);
  expect(dashboard.tabs).toHaveLength(1);
  const panels = dashboard.tabs[0]?.panels ?? [];
  expect(panels.length).toBeGreaterThanOrEqual(5);
  const sqlPanels = panels.filter((panel) => panel.queryType === "sql");
  expect(sqlPanels).toHaveLength(5);
  for (const panel of sqlPanels) {
    const file = Reflect.get(panel, "sqlFile") as keyof typeof sqlFiles;
    expect(sqlFiles[file]).toBeDefined();
    expect(panel.queries[0]?.query.trim()).toBe(sqlFiles[file].trim());
  }
});

test("feed latency and freshness SQL queries aggregate expected metrics", () => {
  const database = new Database(":memory:");
  try {
    database.run(webMetricsSchemaSql);
    const insert = database.query(webMetricsInsertSql);
    insert.run(
      "asm.feed.stage.duration",
      "native",
      "ranking",
      "page",
      null,
      null,
      null,
      10
    );
    insert.run(
      "asm.feed.stage.duration",
      "native",
      "ranking",
      "page",
      null,
      null,
      null,
      30
    );
    insert.run(
      "asm.feed.stage.duration",
      "native",
      "total",
      "freshness",
      null,
      null,
      null,
      55
    );
    insert.run(
      "asm.feed.newest_served_age",
      null,
      null,
      null,
      "asm",
      "latest",
      "available",
      12_000
    );
    insert.run(
      "asm.feed.served_post_age",
      null,
      null,
      null,
      "asm",
      "latest",
      "available",
      24_000
    );
    insert.run(
      "asm.feed.served",
      null,
      null,
      null,
      "asm",
      "latest",
      "available",
      20
    );

    const latency = database
      .query<
        {
          surface: string;
          stage: string;
          request_kind: string;
          samples: number;
          avg_ms: number;
          max_ms: number;
        },
        []
      >(feedLatencySql)
      .all();
    expect(latency).toEqual([
      {
        avg_ms: 55,
        max_ms: 55,
        request_kind: "freshness",
        samples: 1,
        stage: "total",
        surface: "native",
      },
      {
        avg_ms: 20,
        max_ms: 30,
        request_kind: "page",
        samples: 2,
        stage: "ranking",
        surface: "native",
      },
    ]);

    const freshness = database
      .query<
        {
          source: string;
          mode: string;
          reason: string;
          samples: number;
          avg_age_ms: number;
          max_age_ms: number;
        },
        []
      >(feedFreshnessSql)
      .all();
    expect(freshness).toEqual([
      {
        avg_age_ms: 18_000,
        max_age_ms: 24_000,
        mode: "latest",
        reason: "available",
        samples: 2,
        source: "asm",
      },
    ]);
  } finally {
    database.close();
  }
});

test("refresh failure and media classification SQL queries filter relevant rows", () => {
  const database = new Database(":memory:");
  try {
    database.run(webLogsSchemaSql);
    database.run(mediaLogsSchemaSql);
    const insertWeb = database.query(webLogsInsertSql);
    insertWeb.run(
      100,
      "WARN",
      "Recommendation source unavailable; retaining independent source results",
      "native-feed",
      "TimeoutError: timed out"
    );
    insertWeb.run(
      120,
      "WARN",
      "Recommendation source unavailable; retaining independent source results",
      "native-feed",
      "Error: db busy"
    );
    insertWeb.run(
      130,
      "INFO",
      "Recommendation source recovered",
      "native-feed",
      null
    );

    const insertMedia = database.query(mediaLogsInsertSql);
    insertMedia.run(
      200,
      "media classification usage",
      "asm",
      "clef-flash",
      1200,
      4.146
    );
    insertMedia.run(
      210,
      "media classification usage",
      "asm",
      "clef-flash",
      800,
      2.764
    );
    insertMedia.run(220, "worker started", null, null, null, null);

    const failures = database
      .query<
        {
          _timestamp: number;
          source: string;
          failure_count: number;
          sample_error: string;
        },
        []
      >(feedRefreshFailuresSql)
      .all();
    expect(failures).toEqual([
      {
        _timestamp: 120,
        failure_count: 2,
        sample_error: "TimeoutError: timed out",
        source: "native-feed",
      },
    ]);

    const media = database
      .query<
        {
          _timestamp: number;
          classificationSource: string;
          model: string;
          classifications: number;
          total_input_tokens: number;
          total_neurons: number;
        },
        []
      >(mediaPipelineHealthSql)
      .all();
    expect(media).toEqual([
      {
        _timestamp: 210,
        classificationSource: "asm",
        classifications: 2,
        model: "clef-flash",
        total_input_tokens: 2000,
        total_neurons: 6.91,
      },
    ]);
  } finally {
    database.close();
  }
});
