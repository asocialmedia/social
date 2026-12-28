import { Check, CheckCheck, Clock3, RotateCcw } from "lucide-react";

import type { MessageReceipt } from "@/lib/messages/message-receipts";
import { cn } from "@/lib/utils";

export function MessageDeliveryIndicator({
  receipt,
  state,
  className,
}: {
  state: "sending" | "failed" | "acknowledged" | undefined;
  receipt?: MessageReceipt;
  className?: string;
}) {
  let label = "Message sent";
  let icon = <Check aria-hidden="true" className="size-3" />;
  if (state === "sending") {
    label = "Sending message";
    icon = <Clock3 aria-hidden="true" className="size-3" />;
  } else if (state === "failed") {
    label = "Message not sent";
    icon = <RotateCcw aria-hidden="true" className="size-3" />;
  } else if (!state && (receipt === "delivered" || receipt === "read")) {
    label = receipt === "read" ? "Message read" : "Message delivered";
    icon = (
      <CheckCheck
        aria-hidden="true"
        className={cn("size-3.5", receipt === "read" && "text-sky-400")}
        strokeWidth={2.5}
      />
    );
  }
  return (
    <span
      aria-label={label}
      className={cn(
        "msg-bubble-delivery inline-flex h-3.5 w-3.5 items-center justify-center align-middle opacity-70",
        className
      )}
    >
      {icon}
    </span>
  );
}
