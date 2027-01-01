// Resolution for the in-app legal documents, free of React Native and Expo
// imports so it is unit-testable on Node.

export type LegalDocument = "about" | "privacy" | "terms";

interface LegalEntry {
  path: string;
  title: string;
}

// Points at the web app's own public routes rather than a copy, so the copy
// lives in exactly one place and a legal edit reaches the app immediately.
export const LEGAL_DOCUMENTS: Record<LegalDocument, LegalEntry> = {
  about: { path: "/about", title: "About asocialmedia" },
  privacy: { path: "/privacy", title: "Privacy Policy" },
  terms: { path: "/toc", title: "Terms & Conditions" },
};

export const DEFAULT_LEGAL_DOCUMENT: LegalDocument = "terms";

/** Unknown or missing values fall back rather than rendering a blank screen. */
export function resolveLegalDocument(
  raw: string | string[] | undefined
): LegalDocument {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === "about" || value === "privacy" || value === "terms"
    ? value
    : DEFAULT_LEGAL_DOCUMENT;
}

export function resolveLegalFragment(
  raw: string | string[] | undefined
): string | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = value?.trim().replace(/^#+/, "");
  return trimmed || undefined;
}

export function legalDocumentPath(
  document: LegalDocument,
  fragment?: string
): string {
  const { path } = LEGAL_DOCUMENTS[document];
  const normalized = resolveLegalFragment(fragment);
  return normalized ? `${path}#${normalized}` : path;
}

const normalize = (pathname: string) => pathname.replace(/\/+$/, "") || "/";

// Ignore subresource HTTP errors (such as missing favicons or images) so only
// a failing main document replaces the reader view with the retry card.
export function isMainLegalHttpError({
  documentUrl,
  errorUrl,
  statusCode,
}: {
  documentUrl: string;
  errorUrl?: string;
  statusCode: number;
}): boolean {
  if (statusCode < 400) {
    return false;
  }
  if (!errorUrl) {
    return true;
  }
  try {
    const expected = new URL(documentUrl);
    const actual = new URL(errorUrl);
    return (
      expected.origin === actual.origin &&
      normalize(expected.pathname) === normalize(actual.pathname)
    );
  } catch {
    return false;
  }
}

export function legalDocumentTitle(document: LegalDocument): string {
  return LEGAL_DOCUMENTS[document].title;
}
