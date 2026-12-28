import { expect, test } from "bun:test";

import { appChoiceLink } from "./app-choice-link";

test("app choice preserves media and profile destinations without forwarding credentials", () => {
  const link = appChoiceLink(
    new URL(
      "https://asocialmedia.cc/network/bluesky?uri=at%3A%2F%2Fexample&media=2&token=private#secret"
    )
  );
  expect(link).toStartWith(
    "intent://asocialmedia.cc/open-app/network/bluesky?uri=at%3A%2F%2Fexample&media=2#Intent;scheme=https;package=cc.asocialmedia.mobile;"
  );
  expect(link).not.toContain("private");
  expect(link).not.toContain("secret");
  expect(appChoiceLink(new URL("https://asocialmedia.cc/astro"))).toContain(
    "/open-app/users/astro#"
  );
});
test("no app prompt on auth links, unsupported origins or injected intents", () => {
  for (const path of [
    "/about",
    "/verify-email",
    "/reset-password/confirm",
    "/posts/abc;end",
    "/open-app/posts/123",
    "//other.example/",
  ]) {
    expect(appChoiceLink(new URL(path, "https://asocialmedia.cc"))).toBeNull();
  }
});

test("Android handoff preserves notification targets without copying session tokens", () => {
  for (const path of [
    "/settings?tab=privacy&caseId=case1",
    "/a/garden?requests=1",
    "/posts/full-id?comment=reply",
    "/a/garden/chat/ch/threads/t?message=m",
  ]) {
    const link = appChoiceLink(
      new URL(`https://asocialmedia.cc${path}&token=secret`)
    );
    expect(link).toContain(`/open-app${path}#Intent`);
    expect(link).not.toContain("secret");
  }
});

test("Android handoff sends a single opaque Lemmy target without unrelated query data", () => {
  const base = "https://asocialmedia.cc/communities/lemmy?";
  for (const key of ["community", "post"]) {
    const link = appChoiceLink(
      new URL(`${base}${key}=A_1-3&id=extra&token=secret`)
    );
    expect(link).toContain(`/open-app/communities/lemmy?${key}=A_1-3#Intent`);
    expect(link).not.toMatch(/extra|secret/u);
  }
  for (const query of [
    "",
    "post=a&post=b",
    "community=a&post=b",
    "community=../users",
    "post=https://example.org",
  ]) {
    expect(appChoiceLink(new URL(base + query))).toBeNull();
  }
});
