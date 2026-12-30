import { expect, test } from "bun:test";

import type { CommunityCreationQuota } from "@asm/db";
import { communityCreationProgress } from "@asm/ui/lib/community-creation-progress";
import { Button } from "@asm/ui/shadui/button";
import { renderToStaticMarkup } from "react-dom/server";

import { CommunityCreateButton } from "./community-create-button";

const quota: CommunityCreationQuota = {
  owned: 2,
  canCreate: false,
  maxed: false,
  standing: 5200,
  aura: 9000,
  nextRequirement: 8000,
  nextBonus: 0,
  reachAura: 4000,
  reachCounted: 200,
};

function renderGate(overrides: Partial<CommunityCreationQuota> = {}) {
  return renderToStaticMarkup(
    <CommunityCreateButton
      quota={{ ...quota, ...overrides }}
      onCreate={() => {}}
    />
  );
}

test("the inline diagram uses standing even when aura exceeds the target", () => {
  const html = renderGate();
  expect(html).not.toContain("<button");
  expect(html).not.toContain("lucide-lock");
  expect(html).toContain("disc-3d");
  expect(html).toContain("Unlock your 3rd community");
  expect(html).toContain("5,200 / 8,000 standing");
  expect(html).toContain("2,800 to go");
  expect(html).toContain("9,000 aura");
  expect(html).toContain("Views and shares contribute at most 200 standing.");
  const { arc, fraction } = communityCreationProgress(quota);
  expect(fraction).toBeCloseTo(0.65);
  expect(arc[0] / arc[1]).toBeCloseTo(0.65);
  expect(html).toContain(`stroke-dasharray="${arc.join(" ")}"`);
});

test("a nonpositive standing score draws an empty track", () => {
  const html = renderGate({ standing: -10, reachAura: 0 });
  expect(communityCreationProgress({ ...quota, standing: -10 }).fraction).toBe(
    0
  );
  expect(html).not.toContain("stroke-dasharray");
  expect(html).not.toContain("Views and shares");
  expect(html).toContain("8,010 to go");
});

test("the ownership cap has no fictitious next unlock", () => {
  const html = renderGate({ owned: 10, maxed: true, nextRequirement: null });
  expect(html).toContain("Community limit reached");
  expect(html).toContain("You own 10 communities");
  expect(html).not.toContain("to go");
  expect(html).not.toContain("11th");
});

test("eligible accounts retain the creation action and both button variants use medium text", () => {
  const create = renderGate({ canCreate: true, standing: 8000 });
  expect(create).toContain("Create community");
  expect(create).not.toContain("Unlock");
  const neutral = renderToStaticMarkup(
    <Button variant="premium-neutral">All sources</Button>
  );
  expect(neutral).toContain("btn-3d-gray");
  for (const button of [create, neutral]) {
    expect(button).toContain("font-medium");
    expect(button).not.toMatch(/font-(?:semi)?bold/);
  }
});
