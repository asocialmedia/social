"use client";

import {
  discoveryFeedOptions,
  discoveryFeedPress,
  discoveryMenuMotion,
} from "@asm/ui/lib/home-feed-controls";
import type { DiscoveryFleetFeed } from "@asm/ui/lib/home-feed-controls";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@asm/ui/shadui/dropdown-menu";
import { ChevronDown, Flame, Sparkles } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";

import { useFeedReselect } from "@/hooks/feed/use-feed-reselect";
import { cn } from "@/lib/utils";

export function DiscoveryFeedMenu({
  active,
  discovery,
  onChange,
  surface,
}: {
  active: string;
  discovery: DiscoveryFleetFeed;
  onChange: (tab: DiscoveryFleetFeed) => void;
  surface: "Fleets" | "Explore";
}) {
  const reducedMotion = useReducedMotion();
  const trigger = useRef<HTMLButtonElement>(null);
  const headerPressed = useRef(false);
  const [triggerHeight, setTriggerHeight] = useState(0);
  const [closing, setClosing] = useState<DiscoveryFleetFeed | "dismiss" | null>(
    null
  );
  const timing = closing ? discoveryMenuMotion.close : discoveryMenuMotion.open;
  const transition = {
    duration: reducedMotion ? 0 : timing.durationMs / 1000,
    ease: timing.ease,
  };
  const { current, alternative } = discoveryFeedOptions(discovery);
  const CurrentIcon = discovery === "personalized" ? Sparkles : Flame;
  const AlternativeIcon = discovery === "personalized" ? Flame : Sparkles;
  const reselectDiscovery = useFeedReselect(active === discovery, () =>
    onChange(discovery)
  );
  const finishClose = () => {
    if (!closing) {
      return;
    }
    setTriggerHeight(0);
    setClosing(null);
    if (closing !== "dismiss") {
      onChange(closing);
    }
  };
  return (
    <DropdownMenu
      open={triggerHeight > 0 && active === discovery}
      onOpenChange={(open) => {
        headerPressed.current = false;
        const action = discoveryFeedPress(active, discovery);
        if (!open) {
          setClosing((previous) => previous ?? "dismiss");
        } else if (action.type === "navigate") {
          onChange(action.feed);
        } else {
          setClosing(null);
          setTriggerHeight(trigger.current?.offsetHeight ?? 0);
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          ref={trigger}
          {...reselectDiscovery}
          aria-current={active === discovery ? "page" : undefined}
          aria-label={`${current.label}, choose ${surface} feed`}
          className={cn(
            "relative flex min-h-11 shrink-0 items-center gap-1 px-3 text-sm whitespace-nowrap",
            active === discovery
              ? "text-foreground font-semibold"
              : "text-muted-foreground font-medium"
          )}
        >
          <span
            className="relative flex min-h-11 items-center"
            data-home-discovery-label={surface === "Fleets" ? "" : undefined}
          >
            {current.label}
            {active === discovery ? (
              <motion.span
                aria-hidden
                className="absolute inset-x-0 bottom-0 mx-auto h-1 w-[60%] rounded-full bg-linear-to-b from-[#ff9500] to-[#e65500]"
                layout={!reducedMotion}
                data-home-discovery-indicator={
                  surface === "Fleets" ? "" : undefined
                }
              />
            ) : null}
          </span>
          <ChevronDown className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        asChild
        align="end"
        collisionPadding={6}
        sideOffset={-triggerHeight}
        className="flex min-w-[calc(var(--radix-dropdown-menu-trigger-width)+1.75rem)] animate-none! flex-col p-0 font-sans text-sm transition-none duration-0 data-[side=top]:flex-col-reverse"
      >
        <motion.div
          initial={
            reducedMotion ? false : { height: triggerHeight, opacity: 0 }
          }
          animate={
            closing
              ? { height: triggerHeight, opacity: 0 }
              : { height: "auto", opacity: 1 }
          }
          transition={transition}
          onAnimationComplete={finishClose}
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label={`${current.label}, close feed menu`}
            onPointerDown={() => {
              headerPressed.current = true;
            }}
            onClick={(event) => {
              // Radix opens on pointerdown. A touch can finish on the new header.
              if (headerPressed.current || event.detail === 0) {
                setClosing("dismiss");
              }
            }}
            style={{ height: triggerHeight - 2 }}
            className="text-foreground flex shrink-0 cursor-pointer items-center justify-end gap-1 px-[11px] font-semibold whitespace-nowrap"
          >
            <CurrentIcon
              aria-hidden
              className="text-primary mr-2 size-4"
              fill="currentColor"
            />
            {current.label}
            <motion.span
              aria-hidden
              initial={reducedMotion ? false : { rotate: 0 }}
              animate={{ rotate: closing ? 0 : 180 }}
              transition={transition}
            >
              <ChevronDown className="size-3.5" />
            </motion.span>
          </button>
          <span aria-hidden className="bg-border mx-2.5 h-px shrink-0" />
          <DropdownMenuItem
            className="pill-3d-hover m-1 shrink-0 gap-3 rounded-lg px-[7px] whitespace-nowrap"
            onSelect={(event) => {
              event.preventDefault();
              setClosing((previous) => previous ?? alternative.value);
            }}
          >
            <AlternativeIcon
              aria-hidden
              className="size-4"
              fill="currentColor"
            />
            {alternative.label}
          </DropdownMenuItem>
        </motion.div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
