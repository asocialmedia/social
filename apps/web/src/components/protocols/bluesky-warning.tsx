"use client";

import { blueskyLabelDecision } from "@asm/protocols/discovery";
import type { BlueskyContentLabels } from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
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
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-muted-foreground text-sm wrap-anywhere">
          Bluesky warning · {labels.join(", ")}
        </p>
        <Button
          variant="surface"
          aria-expanded={open}
          onClick={() => setRevealed(open ? "" : key)}
        >
          {open ? "Hide" : "Show content"}
        </Button>
      </div>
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
