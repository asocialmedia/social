import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { SignJWT } from "jose";

import {
  cacheJWTValidation,
  extractTokenFromHeader,
  validateJWTToken,
} from "./jwt";

const originalConsoleError = console.error;

const originalEnv = {
  APP_URL: process.env.APP_URL,
  NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
};

describe("jwt helpers", () => {
  let secret: Uint8Array;
  let issuer: string;

  beforeEach(() => {
    console.error = mock(() => {}) as typeof console.error;
    process.env.NEXTAUTH_SECRET = "test-secret";
    process.env.APP_URL = "http://localhost:3000";

    secret = new TextEncoder().encode(process.env.NEXTAUTH_SECRET);
    issuer = process.env.APP_URL;
  });

  afterEach(() => {
    console.error = originalConsoleError;
    if (originalEnv.NEXTAUTH_SECRET === undefined) {
      delete process.env.NEXTAUTH_SECRET;
    } else {
      process.env.NEXTAUTH_SECRET = originalEnv.NEXTAUTH_SECRET;
    }

    if (originalEnv.APP_URL === undefined) {
      delete process.env.APP_URL;
    } else {
      process.env.APP_URL = originalEnv.APP_URL;
    }
  });

  describe("validateJWTToken", () => {
    test("returns valid true for good token", async () => {
      const token = await new SignJWT({ "urn:example:claim": true })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt()
        .setIssuer(issuer)
        .setAudience(issuer)
        .setExpirationTime("2h")
        .sign(secret);

      const result = await validateJWTToken(token);
      expect(result.valid).toBe(true);
      expect(result.payload?.["urn:example:claim"]).toBe(true);
    });

    test("returns valid false for bad token", async () => {
      const result = await validateJWTToken("invalid.token.str");
      expect(result.valid).toBe(false);
      expect(result.error).toBeDefined();
    });
  });

  describe("extractTokenFromHeader", () => {
    test("extracts token when Bearer is present", () => {
      expect(extractTokenFromHeader("Bearer mytoken123")).toBe("mytoken123");
    });
    test("returns null when no Bearer", () => {
      expect(extractTokenFromHeader("mytoken123")).toBeNull();
      expect(extractTokenFromHeader(null)).toBeNull();
    });
  });

  test("cacheJWTValidation throws if no sub", async () => {
    await expect(cacheJWTValidation("test", {})).rejects.toThrow(
      "JWT payload missing sub claim"
    );
  });
});
