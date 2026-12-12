import { describe, expect, test } from "bun:test";

import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  ParentBasedSampler,
} from "@opentelemetry/sdk-trace-base";

import { resolveTraceSampler, shouldDropSpan } from "./otel";

// Minimal ReadableSpan shape: only the fields the filter reads.
function span(name: string, attributes: Record<string, unknown> = {}) {
  return { attributes, name } as unknown as Parameters<
    typeof shouldDropSpan
  >[0];
}

describe("shouldDropSpan", () => {
  test("drops the container health probe by route attribute", () => {
    expect(
      shouldDropSpan(span("GET /api/health", { "http.route": "/api/health" }), [
        "/api/health",
      ])
    ).toBe(true);
  });

  test("drops the health probe by span name alone", () => {
    expect(shouldDropSpan(span("GET /api/health"), ["/api/health"])).toBe(true);
  });

  test("matches Next.js route attribute names", () => {
    expect(
      shouldDropSpan(
        span("executing api route (app) /api/health", {
          "next.route": "/api/health",
        }),
        ["/api/health"]
      )
    ).toBe(true);
  });

  test("keeps real request spans", () => {
    expect(
      shouldDropSpan(span("GET /", { "http.route": "/", "http.target": "/" }), [
        "/api/health",
      ])
    ).toBe(false);
  });

  test("keeps everything when no patterns are configured", () => {
    expect(
      shouldDropSpan(
        span("GET /api/health", { "http.route": "/api/health" }),
        []
      )
    ).toBe(false);
  });

  test("is case-insensitive", () => {
    expect(
      shouldDropSpan(span("GET /API/HEALTH", { "http.route": "/API/HEALTH" }), [
        "/api/health",
      ])
    ).toBe(true);
  });
});

describe("resolveTraceSampler", () => {
  test("defaults to sampled ratio in production and always_on otherwise", () => {
    expect(resolveTraceSampler({ NODE_ENV: "production" })).toBeInstanceOf(
      ParentBasedSampler
    );
    expect(resolveTraceSampler({ NODE_ENV: "test" })).toBeInstanceOf(
      AlwaysOnSampler
    );
  });

  test("honors OTEL_TRACES_SAMPLER overrides", () => {
    expect(
      resolveTraceSampler({
        NODE_ENV: "production",
        OTEL_TRACES_SAMPLER: "always_off",
      })
    ).toBeInstanceOf(AlwaysOffSampler);
    expect(
      resolveTraceSampler({
        NODE_ENV: "production",
        OTEL_TRACES_SAMPLER: "always_on",
      })
    ).toBeInstanceOf(AlwaysOnSampler);
  });

  test("treats blank sampler settings as unset while preserving zero", () => {
    expect(
      resolveTraceSampler({ NODE_ENV: "test", OTEL_TRACES_SAMPLER: " " })
    ).toBeInstanceOf(AlwaysOnSampler);

    const defaults = resolveTraceSampler({ NODE_ENV: "production" }).toString();
    expect(
      resolveTraceSampler({
        NODE_ENV: "production",
        OTEL_TRACES_SAMPLER: "",
        OTEL_TRACES_SAMPLER_ARG: " ",
      }).toString()
    ).toBe(defaults);
    expect(
      resolveTraceSampler({
        NODE_ENV: "production",
        OTEL_TRACES_SAMPLER_ARG: "0",
      }).toString()
    ).toContain("TraceIdRatioBased{0}");
  });
});
