"use client";
import { Card } from "@asm/ui/shadui/card";
import { ListOrdered } from "lucide-react";

export function CommunityRules({
  rules,
}: {
  rules?: readonly string[] | null;
}) {
  if (!rules?.length) {
    return null;
  }
  return (
    <Card className="shrink-0 rounded-2xl! p-4">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <ListOrdered aria-hidden className="text-muted-foreground size-4" />
        Community rules
      </h2>
      <RuleList rules={rules} />
    </Card>
  );
}

function RuleList({ rules }: { rules: readonly string[] }) {
  return (
    <ol className="space-y-3">
      {rules.map((rule, index) => (
        <li
          className="flex items-start gap-2.5 text-sm leading-5 wrap-anywhere"
          key={rule}
        >
          <span
            aria-hidden
            className="chip-3d-raised flex size-5 shrink-0 items-center justify-center rounded-md text-xs font-semibold tabular-nums"
          >
            {index + 1}
          </span>
          {rule}
        </li>
      ))}
    </ol>
  );
}
