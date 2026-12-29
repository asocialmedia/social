import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import ShareButton from "./share-button";

test.each(["standalone", "embedded"] as const)(
  "the %s share trigger renders without mounting dialog content or a session",
  (triggerVariant) => {
    const markup = renderToStaticMarkup(
      <ShareButton
        triggerVariant={triggerVariant}
        className="custom-button"
        iconClassName="custom-icon"
        dialogTitle="Private share dialog"
        postId="example"
      />
    );
    expect(markup).toContain('aria-label="Share"');
    expect(markup).toContain("custom-button");
    expect(markup).toContain("custom-icon");
    expect(markup.includes("pill-3d-hover")).toBe(
      triggerVariant === "standalone"
    );
    expect(markup).not.toContain("Private share dialog");
    expect(markup).not.toContain("dialog");
  }
);
