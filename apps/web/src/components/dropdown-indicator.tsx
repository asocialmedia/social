import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";

export function DropdownIndicator() {
  return (
    <span
      aria-hidden="true"
      className="icon-btn-3d pointer-events-none grid size-7 shrink-0 place-items-center"
    >
      <ChevronDown
        size={16}
        strokeWidth={2.25}
        className="group-open/disclosure:rotate-180 motion-safe:transition-transform"
      />
    </span>
  );
}

export function MenuSelect({
  className = "",
  ...props
}: Omit<ComponentProps<"select">, "multiple" | "size">) {
  return (
    <span className="relative block">
      <select
        {...props}
        className={`premium-input min-h-11 w-full cursor-pointer appearance-none py-2 pr-12 pl-3 disabled:cursor-not-allowed forced-colors:appearance-auto ${className}`}
      />
      <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center forced-colors:hidden">
        <DropdownIndicator />
      </span>
    </span>
  );
}
