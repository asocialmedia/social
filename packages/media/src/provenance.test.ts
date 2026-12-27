import { describe, expect, test } from "bun:test";

import {
  detectAiFromManifestStore,
  detectAiFromXmp,
  isStampableForC2Pa,
} from "./provenance";

const TRAINED_AI =
  "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia";
const CAPTURE = "http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture";

describe("detectAiFromManifestStore", () => {
  test("empty or absent stores report no C2PA and no AI", () => {
    for (const store of [null, {}, { manifests: {} }]) {
      const verdict = detectAiFromManifestStore(store);
      expect(verdict.aiGenerated).toBe(false);
      expect(verdict.c2paPresent).toBe(false);
      expect(verdict.evidence).toEqual([]);
    }
  });

  test("Firefly-style manifest: digitalSourceType + generator", () => {
    const verdict = detectAiFromManifestStore({
      manifests: {
        "urn:uuid:firefly": {
          assertions: [
            {
              data: {
                actions: [
                  {
                    action: "c2pa.created",
                    digitalSourceType: TRAINED_AI,
                    softwareAgent: "Adobe Firefly",
                  },
                ],
              },
              label: "c2pa.actions",
            },
          ],
          claim_generator: "Adobe Firefly Generative AI 1.3",
        },
      },
    });
    expect(verdict.aiGenerated).toBe(true);
    expect(verdict.c2paPresent).toBe(true);
    expect(verdict.evidence.some((e) => e.kind === "digitalSourceType")).toBe(
      true
    );
    expect(verdict.generators.length).toBeGreaterThan(0);
  });

  test("OpenAI-style manifest: generator info array + AI Generated label", () => {
    const verdict = detectAiFromManifestStore({
      manifests: {
        m1: {
          assertions: [
            {
              data: { "@type": "CreativeWork", name: "AI Generated" },
              label: "stds.schema-org.CustomMetadata",
            },
          ],
          claim_generator_info: [{ name: "DALL-E", version: "3" }],
        },
      },
    });
    expect(verdict.aiGenerated).toBe(true);
    expect(verdict.evidence.some((e) => e.kind === "assertion")).toBe(true);
    expect(verdict.generators.join(",")).toMatch(/[Dd][Aa][Ll][Ll]-[Ee]/);
  });

  test("camera capture with ordinary software is not flagged", () => {
    const verdict = detectAiFromManifestStore({
      manifests: {
        m1: {
          assertions: [
            {
              data: {
                actions: [
                  {
                    action: "c2pa.edited",
                    digitalSourceType: CAPTURE,
                    softwareAgent: "Apple Camera",
                  },
                ],
              },
              label: "c2pa.actions",
            },
          ],
          claim_generator: "Adobe Photoshop 25.1 (Macintosh)",
        },
      },
    });
    expect(verdict.aiGenerated).toBe(false);
    expect(verdict.c2paPresent).toBe(true);
  });

  test("ingredient chains are scanned, not just the active manifest", () => {
    const verdict = detectAiFromManifestStore({
      manifests: {
        active: {
          assertions: [],
          claim_generator: "asocialmedia.cc media pipeline v1",
        },
        parent: {
          assertions: [],
          claim_generator: "Midjourney Renderer",
        },
      },
    });
    expect(verdict.aiGenerated).toBe(true);
    expect(verdict.generators.some((g) => /midjourney/i.test(g))).toBe(true);
  });

  test("non-learning algorithmic sources do not imply AI generation", () => {
    const verdict = detectAiFromManifestStore({
      manifests: {
        m1: {
          assertions: [
            {
              data: {
                actions: [
                  {
                    action: "c2pa.created",
                    digitalSourceType:
                      "http://cv.iptc.org/newscodes/digitalsourcetype/algorithmicMedia",
                  },
                ],
              },
              label: "c2pa.actions",
            },
          ],
        },
      },
    });
    expect(verdict.aiGenerated).toBe(false);
  });

  test("recognizes structured AI declarations and alternate field spellings", () => {
    for (const manifest of [
      { claimGeneratorInfo: [{ name: "OpenAI GPT-Image" }] },
      { claimGenerator: "Midjourney Renderer" },
      {
        assertions: [
          {
            label: "c2pa.actions.v2",
            data: { actions: [{ digital_source_type: TRAINED_AI }] },
          },
        ],
      },
      {
        assertions: [
          {
            label: "c2pa.actions",
            data: { actions: [{ software_agent: { name: "Adobe Firefly" } }] },
          },
        ],
      },
      {
        assertions: [
          { label: "cc.asocialmedia.provenance", data: { aiGenerated: true } },
        ],
      },
      {
        assertions: [
          {
            label: "c2pa.metadata",
            data: { "Iptc4xmpExt:DigitalSourceType": TRAINED_AI },
          },
        ],
      },
    ]) {
      expect(
        detectAiFromManifestStore({ manifests: { manifest } }).aiGenerated
      ).toBe(true);
    }
    expect(
      detectAiFromXmp(
        `<Iptc4xmpExt:DigitalSourceType rdf:resource="${TRAINED_AI}"/>`
      ).aiGenerated
    ).toBe(true);
  });

  test("negative declarations, prose, promotions and incidental names never mark an upload", () => {
    const verdict = detectAiFromManifestStore({
      manifests: {
        active: {
          claim_generator: "LumaFusion 5",
          assertions: [
            {
              label: "cc.asocialmedia.provenance",
              data: {
                aiGenerated: false,
                promotionalImage: true,
                uploaderDisplayName: "AI Generated",
              },
            },
            {
              label: "stds.schema-org.CustomMetadata",
              data: {
                name: "Not AI Generated",
                description: "An article about generative AI",
              },
            },
            {
              label: "c2pa.actions.v2",
              data: {
                actions: [
                  { digitalSourceType: CAPTURE, reason: "AI generated?" },
                ],
              },
            },
          ],
        },
      },
    });
    expect(verdict.evidence).toEqual([]);
    expect(verdict.aiGenerated).toBe(false);
    expect(
      detectAiFromXmp(`<x OtherDigitalSourceType="${TRAINED_AI}"/>`).aiGenerated
    ).toBe(false);
  });

  test("malformed manifests never throw", () => {
    const store = {
      manifests: {
        alsoWeird: { assertions: [null, "string", { label: 5 }] },
        broken: null,
        weird: { assertions: "not-an-array", claim_generator: 42 },
      },
    };
    expect(() => detectAiFromManifestStore(store)).not.toThrow();
    // The generator number and junk entries produce no evidence.
    expect(detectAiFromManifestStore(store).aiGenerated).toBe(false);
  });
});

describe("isStampableForC2Pa", () => {
  test("embedded-manifest formats stamp; others fall back to DB-only flag", () => {
    expect(isStampableForC2Pa("image/jpeg")).toBe(true);
    expect(isStampableForC2Pa("image/png")).toBe(true);
    expect(isStampableForC2Pa("image/webp")).toBe(true);
    expect(isStampableForC2Pa("image/avif")).toBe(true);
    expect(isStampableForC2Pa("video/mp4")).toBe(true);
    expect(isStampableForC2Pa("video/webm")).toBe(true);
    expect(isStampableForC2Pa("audio/mp4")).toBe(true);
    expect(isStampableForC2Pa("audio/webm")).toBe(true);
    expect(isStampableForC2Pa("image/gif")).toBe(false);
    expect(isStampableForC2Pa("application/pdf")).toBe(false);
  });
});
