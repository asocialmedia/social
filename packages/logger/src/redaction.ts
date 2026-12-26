import type { Attributes } from "@opentelemetry/api";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";

const sensitiveField =
  /(?:password|passwd|authorization|cookie|token|secret|apikey|privatekey|accesskey|recoverycode|receipt|deletionproof|deviceproof|masterkey|backupcode|otp|passphrase|ciphertext|plaintext|email|ipaddress|searchterms|searchquery|databaseurl|redisurl)|^(?:proof|body|query|headers|ip|payload|session|params|stack)$/iu;
// Receipts can reach interpolated log messages without a field name.
// Hide other isolated SHA-256-sized values too. Trace and span IDs are shorter.
const deletionMaterial = /\b(?:\d{13}\.[a-f0-9-]{36}\.)?[a-f0-9]{64}\b/giu;
const credential = /\b(?:Bearer|Basic)\s+[^\s,]+/giu;
const connection = /\b(?:postgres(?:ql)?|rediss?):\/\/[^\s]+/giu;
const queryString = /(?<separator>[?&])[^\s#]+/gu;
const emailAddress = /[^\s@]{1,128}@[^\s@]{1,255}\.[^\s@]+/gu;
const secretPath =
  /(?<prefix>\/(?:reset-password|verify-email|magic-link)\/)[^/?#\s]+/giu;
const sensitiveAttribute =
  /^(?:db\.(?:statement|query\..*)|exception\.(?:stacktrace|message)|http\.(?:request|response)\.header\..*|url\.query|enduser\..*|user\.id|client\.address|session\.id)$/iu;
const hidden = "[REDACTED]";

// Run after Pino serializes errors, message interpolation and child bindings,
// before the shared stream fans out to stdout, pretty printing and OTLP.
export function redactLogLine(line: string): string {
  try {
    const record: unknown = JSON.parse(line, (key, value: unknown) => {
      if (sensitiveField.test(key.replaceAll(/[^a-z0-9]/giu, ""))) {
        return hidden;
      }
      if (typeof value !== "string") {
        return value;
      }
      return redactText(value);
    });
    return `${JSON.stringify(record)}\n`;
  } catch {
    return '{"level":40,"msg":"Unserializable log suppressed"}\n';
  }
}

function redactText(value: string) {
  return value
    .replaceAll(deletionMaterial, hidden)
    .replaceAll(credential, hidden)
    .replaceAll(connection, hidden)
    .replaceAll(queryString, `$1${hidden}`)
    .replaceAll(secretPath, `$1${hidden}`)
    .replaceAll(emailAddress, hidden);
}

function sanitizedAttributes(attributes: Attributes = {}) {
  const result: Attributes = {};
  for (const [name, value] of Object.entries(attributes)) {
    if (
      sensitiveField.test(name.replaceAll(/[^a-z0-9]/giu, "")) ||
      sensitiveAttribute.test(name)
    ) {
      continue;
    }
    if (typeof value === "string") {
      result[name] = redactText(value);
    } else if (!Array.isArray(value)) {
      result[name] = value;
    }
  }
  return result;
}

export function sanitizeSpan(span: ReadableSpan): ReadableSpan {
  return {
    name: redactText(span.name),
    kind: span.kind,
    spanContext: () => span.spanContext(),
    parentSpanContext: span.parentSpanContext,
    startTime: span.startTime,
    endTime: span.endTime,
    status: { code: span.status.code },
    attributes: sanitizedAttributes(span.attributes),
    links: span.links.map((link) => ({
      ...link,
      attributes: sanitizedAttributes(link.attributes),
    })),
    events: span.events.map((event) => ({
      ...event,
      name: redactText(event.name),
      attributes: sanitizedAttributes(event.attributes),
    })),
    duration: span.duration,
    ended: span.ended,
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    droppedAttributesCount: span.droppedAttributesCount,
    droppedEventsCount: span.droppedEventsCount,
    droppedLinksCount: span.droppedLinksCount,
  };
}
