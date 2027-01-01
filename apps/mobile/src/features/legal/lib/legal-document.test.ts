import { describe, expect, test } from "bun:test";

import {
  DEFAULT_LEGAL_DOCUMENT,
  isMainLegalHttpError,
  legalDocumentPath,
  resolveLegalDocument,
  resolveLegalFragment,
} from "./legal-document";

describe("resolveLegalDocument", () => {
  test("accepts known legal documents and picks the first array value", () => {
    expect(resolveLegalDocument("about")).toBe("about");
    expect(resolveLegalDocument("privacy")).toBe("privacy");
    expect(resolveLegalDocument(["terms", "privacy"])).toBe("terms");
  });

  test("falls back for unknown or missing values", () => {
    expect(resolveLegalDocument(undefined)).toBe(DEFAULT_LEGAL_DOCUMENT);
    expect(resolveLegalDocument("unknown")).toBe(DEFAULT_LEGAL_DOCUMENT);
    expect(resolveLegalDocument([])).toBe(DEFAULT_LEGAL_DOCUMENT);
  });
});

describe("resolveLegalFragment", () => {
  test("normalizes single values, arrays and leading hashes", () => {
    expect(resolveLegalFragment("#cookies")).toBe("cookies");
    expect(resolveLegalFragment(["##data-retention", "other"])).toBe(
      "data-retention"
    );
    expect(resolveLegalFragment("   ")).toBeUndefined();
    expect(resolveLegalFragment("#")).toBeUndefined();
    expect(resolveLegalFragment(undefined)).toBeUndefined();
  });
});

describe("legalDocumentPath", () => {
  test("builds normalized document URLs with optional fragments", () => {
    expect(legalDocumentPath("privacy")).toBe("/privacy");
    expect(legalDocumentPath("about", "#mission")).toBe("/about#mission");
    expect(legalDocumentPath("terms", "   ")).toBe("/toc");
  });
});

describe("isMainLegalHttpError", () => {
  const documentUrl = "https://asocialmedia.cc/privacy#cookies";

  test("ignores non-error statuses", () => {
    expect(
      isMainLegalHttpError({
        documentUrl,
        errorUrl: "https://asocialmedia.cc/privacy",
        statusCode: 200,
      })
    ).toBe(false);
    expect(
      isMainLegalHttpError({
        documentUrl,
        errorUrl: "https://asocialmedia.cc/privacy",
        statusCode: 304,
      })
    ).toBe(false);
  });

  test("ignores subresource errors on other paths or origins", () => {
    expect(
      isMainLegalHttpError({
        documentUrl,
        errorUrl: "https://asocialmedia.cc/favicon.ico",
        statusCode: 404,
      })
    ).toBe(false);
    expect(
      isMainLegalHttpError({
        documentUrl,
        errorUrl: "https://cdn.example.com/privacy",
        statusCode: 500,
      })
    ).toBe(false);
  });

  test("flags HTTP errors for the main document regardless of trailing slash or fragment", () => {
    expect(
      isMainLegalHttpError({
        documentUrl,
        errorUrl: "https://asocialmedia.cc/privacy/",
        statusCode: 500,
      })
    ).toBe(true);
    expect(
      isMainLegalHttpError({
        documentUrl,
        errorUrl: "https://asocialmedia.cc/privacy?ref=app",
        statusCode: 404,
      })
    ).toBe(true);
  });

  test("flags errors with no URL and ignores unparseable URLs", () => {
    expect(
      isMainLegalHttpError({
        documentUrl,
        statusCode: 502,
      })
    ).toBe(true);
    expect(
      isMainLegalHttpError({
        documentUrl,
        errorUrl: "not a url",
        statusCode: 500,
      })
    ).toBe(false);
  });
});
