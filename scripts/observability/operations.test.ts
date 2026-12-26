import { Database } from "bun:sqlite";
import { test, expect } from "bun:test";

import classification from "./dashboards/classification.json";
import overview from "./dashboards/feed-quality.json";
import freshness from "./dashboards/freshness.json";
import infrastructure from "./dashboards/infrastructure.json";
import recommendations from "./dashboards/recommendations.json";
import workers from "./dashboards/workers.json";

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
    database.run(
      "CREATE TABLE asm_feed_feedback_received(source TEXT,event TEXT,__hash__ INTEGER,start_time INTEGER,value REAL)"
    );
    database.run(
      "INSERT INTO asm_feed_feedback_received VALUES ('native','SKIP',1,1,100), ('native','SKIP',1,1,103), ('native','SKIP',1,2,0), ('native','SKIP',1,2,1)"
    );
    const query = recommendations.tabs[0]?.panels.find(
      (panel) => panel.id === "feedback"
    )?.queries[0]?.query;
    if (!query) {
      throw new Error("Missing feedback query");
    }
    expect(database.query(query).get()).toEqual({
      source: "native",
      event: "SKIP",
      total: 4,
    });
    database.run(
      "CREATE TABLE asm_classifier_logs(body TEXT,completed INTEGER,rejected INTEGER,failed INTEGER,mean_us INTEGER)"
    );
    database.run(
      "INSERT INTO asm_classifier_logs VALUES ('worker.summary',3,0,0,1000),('worker.summary',0,0,1,9000)"
    );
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
