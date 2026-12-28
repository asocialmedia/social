"use client";
import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import {
  Drawer,
  DrawerContent,
  DrawerClose,
  DrawerTitle,
  DrawerDescription,
  DrawerTrigger,
} from "@asm/ui/shadui/drawer";
import { ListOrdered, X } from "lucide-react";

import { ORANGE_GRADIENT_CLASS } from "@/components/settings/settings-section-card";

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

export function CommunityRulesDrawer({
  slug,
  rules,
}: {
  slug: string;
  rules?: readonly string[] | null;
}) {
  if (!rules?.length) {
    return null;
  }
  return (
    <Drawer shouldScaleBackground={false}>
      <DrawerTrigger asChild>
        <Button
          type="button"
          variant="premium-neutral"
          size="sm"
          className="h-9 shrink-0 gap-1.5 rounded-full! px-3! py-0! text-xs! font-medium! xl:hidden"
          aria-label="Community rules"
        >
          <ListOrdered aria-hidden className="size-4" />
          <span className="max-[350px]:sr-only">Rules</span>
        </Button>
      </DrawerTrigger>
      <DrawerContent
        className="mx-auto max-h-[80dvh] max-w-lg rounded-t-3xl! pb-[max(1.5rem,env(safe-area-inset-bottom))]"
        showHandle={false}
      >
        <div className="bg-muted-foreground/30 mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full" />
        <div className="border-border/60 flex shrink-0 items-center gap-3 border-b px-5 py-4">
          <span
            className={`${ORANGE_GRADIENT_CLASS} grid size-10 shrink-0 place-items-center rounded-xl`}
          >
            <ListOrdered aria-hidden className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <DrawerTitle>Community rules</DrawerTitle>
            <DrawerDescription className="mt-1 truncate">
              a/{slug}
            </DrawerDescription>
          </div>
          <DrawerClose
            className="icon-btn-3d grid size-10 shrink-0 place-items-center rounded-full"
            aria-label="Close rules"
          >
            <X className="size-4" />
          </DrawerClose>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-5">
          <RuleList rules={rules} />
        </div>
      </DrawerContent>
    </Drawer>
  );
}
