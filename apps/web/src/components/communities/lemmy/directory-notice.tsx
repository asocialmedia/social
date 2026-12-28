import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import errorImage from "@assets/general/error.png";
import { RotateCw } from "lucide-react";
import Image from "next/image";

export function LemmyDirectoryNotice({
  hasResults,
  isRetrying,
  onRetry,
  partial,
}: {
  hasResults: boolean;
  isRetrying: boolean;
  onRetry: () => void;
  partial: boolean;
}) {
  return (
    <Card className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 rounded-2xl! p-3 @min-[28rem]:grid-cols-[auto_minmax(0,1fr)_auto] @min-[28rem]:px-4">
      <Image
        alt=""
        className="size-11 object-contain"
        height={44}
        width={44}
        src={errorImage}
      />
      <output>
        <span className="text-foreground block text-sm font-semibold tracking-tight">
          {partial
            ? "Some communities didn’t load"
            : "Lemmy is temporarily unavailable"}
        </span>
        <span className="text-muted-foreground mt-0.5 block text-xs leading-relaxed">
          {partial && hasResults
            ? "You can still browse the Lemmy communities below."
            : "Try again in a moment to load Lemmy communities."}
        </span>
      </output>
      <Button
        aria-busy={isRetrying}
        className="col-start-2 justify-self-start rounded-xl! @min-[28rem]:col-start-3"
        disabled={isRetrying}
        onClick={onRetry}
        type="button"
        variant="premium-neutral"
      >
        <RotateCw
          aria-hidden="true"
          className={isRetrying ? "motion-safe:animate-spin" : undefined}
        />
        Retry
      </Button>
    </Card>
  );
}
