import { describe, expect, test } from "bun:test";

import { resolveClassifierEndpoint } from "./classifier-endpoint";

describe("resolveClassifierEndpoint", () => {
  test("preserves reverse-proxy path prefixes for both classifier routes", () => {
    expect(
      resolveClassifierEndpoint(
        "https://protoalt.asocialmedia.cc/classifier",
        "/v1/model"
      ).href
    ).toBe("https://protoalt.asocialmedia.cc/classifier/v1/model");
    expect(
      resolveClassifierEndpoint(
        "https://protoalt.asocialmedia.cc/classifier/",
        "/v1/classify"
      ).href
    ).toBe("https://protoalt.asocialmedia.cc/classifier/v1/classify");
  });

  test("resolves root origins and allowed local development HTTP hosts", () => {
    expect(
      resolveClassifierEndpoint("http://127.0.0.1:3014", "/v1/classify").href
    ).toBe("http://127.0.0.1:3014/v1/classify");
    expect(
      resolveClassifierEndpoint("http://asmdev-classifier:3014/", "/v1/model")
        .href
    ).toBe("http://asmdev-classifier:3014/v1/model");
    expect(
      resolveClassifierEndpoint("http://localhost:3014", "/v1/model").href
    ).toBe("http://localhost:3014/v1/model");
  });

  test("never changes origin or host when the configured path starts with double slashes", () => {
    const remote = resolveClassifierEndpoint(
      "https://trusted.example//other.example",
      "/v1/classify"
    );
    expect(remote.origin).toBe("https://trusted.example");
    expect(remote.hostname).toBe("trusted.example");

    const local = resolveClassifierEndpoint(
      "http://localhost//remote.example",
      "/v1/model"
    );
    expect(local.origin).toBe("http://localhost");
    expect(local.hostname).toBe("localhost");
  });

  test("rejects cleartext remote hosts, embedded credentials, queries, and hashes", () => {
    for (const invalid of [
      "http://protoalt.asocialmedia.cc/classifier",
      "https://user:pass@protoalt.asocialmedia.cc/classifier",
      "https://protoalt.asocialmedia.cc/classifier?token=secret",
      "https://protoalt.asocialmedia.cc/classifier#fragment",
      "ftp://protoalt.asocialmedia.cc/classifier",
    ]) {
      expect(() => resolveClassifierEndpoint(invalid, "/v1/model")).toThrow(
        "Invalid classifier endpoint"
      );
    }
  });
});
