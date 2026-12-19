"use client";

import {
  Close,
  Content,
  Description,
  Overlay,
  Portal,
  Root,
  Title,
  Trigger,
} from "@radix-ui/react-dialog";
import { Cross2Icon } from "@radix-ui/react-icons";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import type * as React from "react";
import type {
  ComponentPropsWithoutRef,
  ElementRef,
  HTMLAttributes,
} from "react";

import { cn } from "../lib/utils";

const Sheet = Root;

const SheetTrigger = Trigger;

const SheetClose = Close;

const SheetPortal = Portal;

// Allows compound sheets to keep every interactive surface inside one focus scope.
const SheetDialogContent = Content;

const SheetOverlay = ({
  className,
  ref,
  ...props
}: ComponentPropsWithoutRef<typeof Overlay> & {
  ref?: React.Ref<ElementRef<typeof Overlay> | null>;
}) => (
  <Overlay
    className={cn(
      "data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=open]:animate-in fixed inset-0 z-50 bg-black/80",
      className
    )}
    {...props}
    ref={ref}
  />
);
SheetOverlay.displayName = Overlay.displayName;

const sheetVariants = cva(
  "panel-3d data-[state=closed]:animate-out data-[state=open]:animate-in fixed z-50 gap-4 p-4 transition ease-in-out data-[state=closed]:duration-300 data-[state=open]:duration-500",
  {
    defaultVariants: {
      side: "right",
    },
    variants: {
      side: {
        bottom:
          "data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom inset-x-0 bottom-0 rounded-t-2xl!",
        left: "data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left inset-y-0 left-0 h-full w-3/4 rounded-r-2xl! sm:max-w-sm",
        right:
          "data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right inset-y-0 right-0 h-full w-3/4 rounded-l-2xl! sm:max-w-sm",
        top: "data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top inset-x-0 top-0 rounded-b-2xl!",
      },
    },
  }
);

interface SheetContentProps
  extends
    ComponentPropsWithoutRef<typeof Content>,
    VariantProps<typeof sheetVariants> {}

const SheetContent = ({
  side = "right",
  className,
  children,
  ref,
  // Off for a surface that provides its own dismissal. The default below is a
  // 16px icon with no padding, which is a fine affordance on a desktop panel and a
  // poor one on a touch screen; a bottom sheet at a thumb's reach wants a control
  // it can actually hit, so the caller that decides the height also decides this.
  showCloseButton = true,
  ...props
}: SheetContentProps & {
  ref?: React.Ref<ElementRef<typeof Content> | null>;
  showCloseButton?: boolean;
}) => (
  <SheetPortal>
    <SheetOverlay />
    <Content
      className={cn(sheetVariants({ side }), className)}
      ref={ref}
      {...props}
    >
      {showCloseButton ? (
        <Close className="icon-btn-3d focus-visible:ring-ring focus-visible:outline-foreground absolute top-3 right-3 flex size-11 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none sm:size-9">
          <Cross2Icon className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </Close>
      ) : null}
      {children}
    </Content>
  </SheetPortal>
);
SheetContent.displayName = Content.displayName;

const SheetHeader = ({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col space-y-2 text-center sm:text-left",
      className
    )}
    {...props}
  />
);
SheetHeader.displayName = "SheetHeader";

const SheetFooter = ({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
      className
    )}
    {...props}
  />
);
SheetFooter.displayName = "SheetFooter";

const SheetTitle = ({
  className,
  ref,
  ...props
}: ComponentPropsWithoutRef<typeof Title> & {
  ref?: React.Ref<ElementRef<typeof Title> | null>;
}) => (
  <Title
    className={cn("text-foreground text-lg font-semibold", className)}
    ref={ref}
    {...props}
  />
);
SheetTitle.displayName = Title.displayName;

const SheetDescription = ({
  className,
  ref,
  ...props
}: ComponentPropsWithoutRef<typeof Description> & {
  ref?: React.Ref<ElementRef<typeof Description> | null>;
}) => (
  <Description
    className={cn("text-muted-foreground text-sm", className)}
    ref={ref}
    {...props}
  />
);
SheetDescription.displayName = Description.displayName;

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetDialogContent,
  SheetFooter,
  SheetHeader,
  SheetOverlay,
  SheetPortal,
  SheetTitle,
  SheetTrigger,
};
