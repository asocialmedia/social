"use client";

import { blueskyLabelDecision } from "@asm/protocols/discovery";
import type { BlueskyContentLabels } from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import { ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { useNetworkSettings } from "@/hooks/feed/use-network-settings";

interface WarningProps {
  item: BlueskyContentLabels;
  children: ReactNode;
}

function LabeledContent({ item, children }: WarningProps) {
  const network = useNetworkSettings();
  const [revealed, setRevealed] = useState("");
  const { visibility, labels } = blueskyLabelDecision(
    item,
    network.settings.preferences.blueskyLabels
  );
  if (!network.ready || visibility === "hide") {
    return (
      <p className="text-muted-foreground p-4 text-sm">
        Hidden by your Bluesky label settings.
      </p>
    );
  }
  if (visibility === "show") {
    return children;
  }
  const key = JSON.stringify([network.viewer, network.scope, labels]);
  const open = key === revealed;
  return (
    <>
      <Card className="m-3 flex flex-wrap items-center gap-3 rounded-2xl! p-3.5">
        <span className="orange-3d-surface flex size-9 shrink-0 items-center justify-center rounded-xl bg-linear-to-b from-[#ff9500] to-[#e65500] text-white">
          <ShieldAlert className="size-4" />
        </span>
        <div className="min-w-28 flex-1">
          <p className="text-sm font-semibold">Bluesky warning</p>
          <p className="text-muted-foreground text-xs wrap-anywhere">
            {labels.join(", ")}
          </p>
        </div>
        <Button
          type="button"
          variant="surface"
          aria-expanded={open}
          onClick={() => setRevealed(open ? "" : key)}
        >
          {open ? "Hide" : "Show content"}
        </Button>
      </Card>
      {open ? children : null}
    </>
  );
}

export function BlueskyWarning(props: WarningProps) {
  return blueskyLabelDecision(props.item).visibility === "show" ? (
    props.children
  ) : (
    <LabeledContent {...props} />
  );
}
