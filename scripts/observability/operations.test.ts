import { Database } from "bun:sqlite";
import { test, expect } from "bun:test";

import classification from "./dashboards/classification.json";
import overview from "./dashboards/feed-quality.json";
import freshness from "./dashboards/freshness.json";
import infrastructure from "./dashboards/infrastructure.json";
import recommendations from "./dashboards/recommendations.json";
import workers from "./dashboards/workers.json";
import classifierRows from "./sql/fixtures/classifier-rows.sql" with { type: "text" };
import classifierSchema from "./sql/fixtures/classifier-schema.sql" with { type: "text" };
import feedbackRows from "./sql/fixtures/feedback-rows.sql" with { type: "text" };
import feedbackSchema from "./sql/fixtures/feedback-schema.sql" with { type: "text" };

test("operational dashboards use the correct signal and reuse the tested overview SQL", () => {
  const all = [
    classification,
    freshness,
    infrastructure,
    recommendations,
    workers,
  ];
  for (const dashboard of all) {
    const panels = dashboard.tabs.flatMap((tab) => tab.panels);
    expect(panels.length).toBeGreaterThanOrEqual(2);
    for (const panel of panels) {
      const query = panel.queries[0];
      if (!query) {
        throw new Error("Missing panel query");
      }
      expect(query.query).toContain(`FROM "${query.fields.stream}"`);
      expect(query.fields.stream_type).toBe(
        query.fields.stream.endsWith("_logs") ? "logs" : "metrics"
      );
      if ("sqlFile" in panel) {
        const source = overview.tabs
          .flatMap((tab) => tab.panels)
          .find((item) => item.sqlFile === panel.sqlFile);
        expect(source?.queries[0]?.query.trim()).toBe(query.query.trim());
      }
    }
  }
});

test("counter deltas survive process restarts and worker averages weight each request", () => {
  const database = new Database(":memory:");
  try {
    database.run(feedbackSchema);
    database.run(feedbackRows);
    const query = recommendations.tabs[0]?.panels.find(
      (panel) => panel.id === "feedback"
    )?.queries[0]?.query;
    if (!query) {
      throw new Error("Missing feedback query");
    }
    expect(
      database.query(query.replaceAll("$__range_ms", "1000")).get()
    ).toEqual({
      source: "native",
      event: "SKIP",
      total: 11,
    });
    database.run(classifierSchema);
    database.run(classifierRows);
    const inference = classification.tabs[0]?.panels.find(
      (panel) => panel.id === "inference"
    )?.queries[0]?.query;
    if (!inference) {
      throw new Error("Missing classifier query");
    }
    expect(database.query(inference).get()).toEqual({
      completed: 3,
      rejected: 0,
      failed: 1,
      mean_ms: 3,
    });
  } finally {
    database.close();
  }
});
