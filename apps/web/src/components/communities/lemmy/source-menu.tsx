"use client";

import { useState } from "react";

import { FeedSettingsMenu } from "@/components/home/feedview/feed-settings-menu";
import {
  AllNetworksMark,
  AsmMark,
  ORANGE_FILL,
  SourceOptions,
} from "@/components/protocols/source-options";
import type { SourceOption } from "@/components/protocols/source-options";

import { LemmyIcon } from "./badge";
import type { CommunitySource } from "./directory";

const sources: SourceOption<CommunitySource>[] = [
  {
    value: "All",
    label: "All",
    description: "ASM and federated communities",
    mark: <AllNetworksMark />,
  },
  {
    value: "ASM",
    label: "ASM",
    description: "Communities on asocialmedia",
    mark: <AsmMark />,
    fill: ORANGE_FILL,
    whiteOnFill: true,
  },
  {
    value: "Lemmy",
    label: "Lemmy",
    description: "Public communities across the Fediverse",
    mark: <LemmyIcon className="size-[18px]" />,
    idleTone: "text-foreground",
  },
];

export function CommunitySourceMenu({
  value,
  onChange,
}: {
  value: CommunitySource;
  onChange: (value: CommunitySource) => void;
}) {
  const [open, setOpen] = useState(false);
  const select = (source: CommunitySource) => {
    onChange(source);
    setOpen(false);
  };
  return (
    <FeedSettingsMenu
      title="Community source"
      label={`${value}, choose community source`}
      open={open}
      onOpenChange={setOpen}
      isCustomized={value !== "All"}
      onReset={() => select("All")}
    >
      <SourceOptions options={sources} activeSource={value} onChange={select} />
    </FeedSettingsMenu>
  );
}
