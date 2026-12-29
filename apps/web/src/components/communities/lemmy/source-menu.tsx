"use client";

import { Button } from "@asm/ui/shadui/button";
import { ChevronDown } from "lucide-react";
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
    mark: (
      <span className="flex size-5 items-center justify-center rounded-md bg-zinc-900">
        <LemmyIcon className="size-[18px]" />
      </span>
    ),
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
  const label = `${value}, choose community source`;
  const selected = sources.find((item) => item.value === value);
  const select = (source: CommunitySource) => {
    onChange(source);
    setOpen(false);
  };
  return (
    <FeedSettingsMenu
      title="Community source"
      label={label}
      trigger={
        <Button
          aria-label={label}
          className="group h-10 w-full min-w-0 gap-2 rounded-xl px-3 text-sm"
          type="button"
          variant="premium-neutral"
        >
          {value === "All" ? (
            <span aria-hidden className="flex -space-x-1">
              <span className="chip-3d grid size-6 place-items-center rounded-full!">
                <AsmMark />
              </span>
              <span className="grid size-6 place-items-center rounded-full bg-zinc-800 ring-1 ring-white/25">
                <LemmyIcon className="size-4" />
              </span>
            </span>
          ) : (
            selected?.mark
          )}
          <span className="truncate">
            {value === "All" ? "All sources" : value}
          </span>
          <ChevronDown
            aria-hidden
            className="text-muted-foreground ml-auto size-3.5! transition-transform group-data-[state=open]:rotate-180"
          />
        </Button>
      }
      open={open}
      onOpenChange={setOpen}
      isCustomized={value !== "All"}
      onReset={() => select("All")}
    >
      <SourceOptions options={sources} activeSource={value} onChange={select} />
    </FeedSettingsMenu>
  );
}
