// Content provenance (C2PA) contracts and AI-generation heuristics. This
// module stays pure like the rest of @asm/media: it classifies an already-
// parsed C2PA manifest store and knows nothing about the native reader that
// produces it. Both the worker (scan stage) and the web app import from here.

// IPTC NewsCodes digitalSourceType URIs that indicate machine-generated
// content. Conventional CGI and mathematical renders are synthetic too, but
// they must not receive an AI-generated badge without an AI signal.
export const SYNTHETIC_DIGITAL_SOURCE_TYPES = [
  "trainedAlgorithmicMedia",
  "compositeWithTrainedAlgorithmicMedia",
] as const;

// Match generator names as tokens so conventional tools such as LumaFusion
// cannot acquire a badge just because their names contain a shorter model name.
export const KNOWN_AI_GENERATORS = [
  "dall-e",
  "dalle",
  "openai",
  "chatgpt",
  "gpt-image",
  "adobe firefly",
  "firefly generative",
  "midjourney",
  "stable diffusion",
  "stablediffusion",
  "comfyui",
  "automatic1111",
  "invokeai",
  "black forest labs",
  "flux.",
  "imagen",
  "gemini",
  "sora",
  "veo",
  "runway",
  "leonardo.ai",
  "ideogram",
  "bing image creator",
  "copilot designer",
  "canva magic",
  "nightcafe",
  "craiyon",
  "recraft",
  "krea",
  "luma",
  "pika",
  "kling",
  "hailuo",
  "minimax",
  "hunyuan",
  "seedream",
  "grok",
] as const;

const generatorPatterns = KNOWN_AI_GENERATORS.map((name) => ({
  name,
  pattern: new RegExp(
    `(?:^|[^a-z0-9])${name.replaceAll(".", "\\.")}${name.endsWith(".") ? "" : "(?![a-z])"}`,
    "i"
  ),
}));

export interface AiEvidence {
  /** What kind of signal fired. */
  kind: "digitalSourceType" | "generator" | "assertion";
  /** Where it came from: action name, assertion label, or generator field. */
  source: string;
  detail: string;
}

export interface AiProvenanceVerdict {
  aiGenerated: boolean;
  c2paPresent: boolean;
  evidence: AiEvidence[];
  generators: string[];
}

/** Persisted on Media.aiProvenance alongside the boolean flag. */
export interface MediaAiProvenance extends AiProvenanceVerdict {
  detectedAt: string;
  /** True when our own signed manifest was embedded into the published copy. */
  stamped: boolean;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return typeof value === "object" && value !== null
    ? (value as UnknownRecord)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Extracts every action from a manifest's assertions. Actions live inside the
 * `c2pa.actions` assertion's data array; older writers occasionally nest them
 * differently, so anything labelled "*.actions" is treated as a candidate.
 */
function collectActions(assertions: unknown[]): UnknownRecord[] {
  const actions: UnknownRecord[] = [];
  for (const raw of assertions) {
    const assertion = asRecord(raw);
    if (!assertion) {
      continue;
    }
    const label = asString(assertion.label);
    if (!label || !/\.actions(?:\.v\d+)?$/.test(label.toLowerCase())) {
      continue;
    }
    const data = asRecord(assertion.data);
    const list = data?.actions;
    if (Array.isArray(list)) {
      for (const action of list) {
        const record = asRecord(action);
        if (record) {
          actions.push(record);
        }
      }
    }
  }
  return actions;
}

function classifyDigitalSourceType(value: string): AiEvidence["kind"] | null {
  const matches = SYNTHETIC_DIGITAL_SOURCE_TYPES.some(
    (type) =>
      value === `http://cv.iptc.org/newscodes/digitalsourcetype/${type}` ||
      value === `https://cv.iptc.org/newscodes/digitalsourcetype/${type}`
  );
  return matches ? "digitalSourceType" : null;
}

export function detectAiFromXmp(xmp?: string): AiProvenanceVerdict {
  const evidence: AiEvidence[] = [];
  for (const match of (xmp ?? "").matchAll(
    /(?:<|\s)(?:[A-Za-z_][\w.-]*:)?DigitalSourceType(?:\s+rdf:resource)?(?:\s*=\s*["']|\s*>\s*)(?<source>https?:\/\/cv\.iptc\.org\/newscodes\/digitalsourcetype\/[A-Za-z]+)(?=\s*["'<])/g
  )) {
    const source = match.groups?.source;
    if (source && classifyDigitalSourceType(source)) {
      evidence.push({
        detail: "XMP DigitalSourceType declaration",
        kind: "digitalSourceType",
        source,
      });
    }
  }
  return {
    aiGenerated: evidence.length > 0,
    c2paPresent: false,
    evidence,
    generators: [],
  };
}

function classifyGeneratorText(value: string): string | null {
  return (
    generatorPatterns.find(({ pattern }) => pattern.test(value))?.name ?? null
  );
}

/**
 * Classifies a C2PA manifest store (the JSON returned by Reader.json()) for
 * AI-generation signals. Tolerates both snake_case and camelCase shapes and
 * scans every manifest in the store, because a re-saved asset keeps its
 * original generator manifest as an ingredient.
 */
export function detectAiFromManifestStore(
  manifestStore: unknown
): AiProvenanceVerdict {
  const evidence: AiEvidence[] = [];
  const generators = new Set<string>();
  const store = asRecord(manifestStore);
  const manifests =
    store && typeof store.manifests === "object" && store.manifests !== null
      ? Object.values(store.manifests as Record<string, unknown>)
      : [];

  for (const raw of manifests) {
    const manifest = asRecord(raw);
    if (!manifest) {
      continue;
    }

    // Generator identity: claim_generator string and its info array.
    const claimGenerator = asString(
      manifest.claim_generator ?? manifest.claimGenerator
    );
    if (claimGenerator) {
      const needle = classifyGeneratorText(claimGenerator);
      if (needle) {
        generators.add(claimGenerator);
        evidence.push({
          detail: `claim_generator "${claimGenerator}"`,
          kind: "generator",
          source: needle,
        });
      }
    }
    const claimInfo =
      manifest.claim_generator_info ?? manifest.claimGeneratorInfo;
    if (Array.isArray(claimInfo)) {
      for (const rawInfo of claimInfo) {
        const info = asRecord(rawInfo);
        const name = asString(info?.name);
        if (!name) {
          continue;
        }
        const needle = classifyGeneratorText(name);
        if (needle) {
          generators.add(name);
          evidence.push({
            detail: `claim_generator_info "${name}"`,
            kind: "generator",
            source: needle,
          });
        }
      }
    }

    // Actions: per-action digitalSourceType is the strongest standard signal.
    const assertions = Array.isArray(manifest.assertions)
      ? manifest.assertions
      : [];
    for (const action of collectActions(assertions)) {
      const actionName = asString(action.action) ?? "unknown-action";
      const dst = asString(
        action.digitalSourceType ?? action.digital_source_type
      );
      if (dst && classifyDigitalSourceType(dst) === "digitalSourceType") {
        evidence.push({
          detail: `${actionName} declared ${dst}`,
          kind: "digitalSourceType",
          source: dst,
        });
      }
      const agent = action.softwareAgent ?? action.software_agent;
      const softwareAgent = asString(agent) ?? asString(asRecord(agent)?.name);
      if (softwareAgent) {
        const needle = classifyGeneratorText(softwareAgent);
        if (needle) {
          generators.add(softwareAgent);
          evidence.push({
            detail: `${actionName} softwareAgent "${softwareAgent}"`,
            kind: "generator",
            source: needle,
          });
        }
      }
    }

    // Inspect structured values only. Searching serialized JSON also matches
    // an aiGenerated key set to false, a caption, or a publisher's name.
    for (const rawAssertion of assertions) {
      const assertion = asRecord(rawAssertion);
      const label = asString(assertion?.label);
      const data = asRecord(assertion?.data);
      if (!label || !data) {
        continue;
      }
      const source = asString(
        data["Iptc4xmpExt:DigitalSourceType"] ??
          data.digitalSourceType ??
          data.DigitalSourceType ??
          data.additionalType
      );
      if (source && classifyDigitalSourceType(source)) {
        evidence.push({
          detail: `${label} declared ${source}`,
          kind: "digitalSourceType",
          source,
        });
      }
      if (
        data.aiGenerated === true ||
        data.ai_generated === true ||
        (label === "stds.schema-org.CustomMetadata" &&
          /^(?:ai[-_ ]?generated|generative ai)$/iu.test(
            asString(data.name)?.trim() ?? ""
          ))
      ) {
        evidence.push({
          detail: `AI generation declared by ${label}`,
          kind: "assertion",
          source: label,
        });
      }
    }
  }

  return {
    aiGenerated: evidence.length > 0,
    c2paPresent: manifests.length > 0,
    evidence,
    generators: [...generators].toSorted(),
  };
}

// Reverse-DNS label for the platform provenance assertion added to every
// stampable asset. Ingredient chain preserves any upstream Firefly/DALL-E
// manifests; this label identifies *our* assertion inside the store.
export const PLATFORM_PROVENANCE_LABEL = "cc.asocialmedia.provenance";

export interface PlatformProvenance {
  platform: "asocialmedia.cc";
  mediaId: string;
  hashedUploaderId: string | null;
  uploaderDisplayName: string | null;
  uploaderUsername: string | null;
  pipelineVersion: string;
  encoderVersion: string;
  stampedAt: string;
}

/** MIME types we can embed a signed C2PA manifest into at publish time. */
const STAMPABLE_MIME_PREFIXES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/heic",
  "image/heif",
  "image/tiff",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "audio/mp4",
  "audio/mpeg",
  "audio/webm",
  "audio/ogg",
];

export function isStampableForC2Pa(mime: string): boolean {
  const normalized = mime.toLowerCase();
  return STAMPABLE_MIME_PREFIXES.some((prefix) =>
    normalized.startsWith(prefix)
  );
}
