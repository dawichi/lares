/** shadcn/ui Sheet (MIT, adapted): a side panel on Radix Dialog, used for the sidebar on narrow windows. */
import * as SheetPrimitive from "@radix-ui/react-dialog";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

export const Sheet = SheetPrimitive.Root;
export const SheetTitle = SheetPrimitive.Title;
export const SheetDescription = SheetPrimitive.Description;

export function SheetContent({ className, children, ...props }: ComponentProps<typeof SheetPrimitive.Content>) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay className="animate-fade-in fixed inset-0 z-50 bg-black/40" />
      <SheetPrimitive.Content
        className={cn("animate-slide-in fixed inset-y-0 left-0 z-50 flex h-full flex-col shadow-xl", className)}
        {...props}
      >
        {children}
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}
