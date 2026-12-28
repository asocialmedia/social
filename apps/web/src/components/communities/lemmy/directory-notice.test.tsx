import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { LemmyDirectoryNotice } from "./directory-notice";

function notice(partial: boolean, hasResults: boolean, isRetrying = false) {
  return renderToStaticMarkup(
    <LemmyDirectoryNotice
      hasResults={hasResults}
      isRetrying={isRetrying}
      onRetry={() => {}}
      partial={partial}
    />
  );
}

test("a partial directory points to the available communities only when there are matches", () => {
  const html = notice(true, true);
  expect(html).toContain("Some communities didn’t load");
  expect(html).toContain("browse the Lemmy communities below");
  expect(notice(true, false)).not.toContain("below");
  expect(html).toContain("surface-3d");
  expect(html).toContain("error.png");
  expect(html).toContain("btn-3d-gray");
  expect(html).toContain("Retry");
  expect(html).not.toContain("disabled=");
});

test("the outage notice prevents concurrent retries", () => {
  const html = notice(false, false, true);
  expect(html).toContain("Lemmy is temporarily unavailable");
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain("disabled=");
  expect(html).not.toContain("below");
});
