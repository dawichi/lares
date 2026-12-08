/**
 * Toasts on Radix Toast, styled like shadcn/ui's (MIT). shadcn's current toast component (Sonner) injects its
 * stylesheet as a <style> element, which the dashboard's CSP refuses, so Radix Toast is used directly. Toasts
 * confirm small actions ("Reference copied"); they never carry information that isn't also on the page.
 */
import * as ToastPrimitive from "@radix-ui/react-toast";
import XIcon from "lucide-react/icons/x";
import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import { cn } from "../../lib/utils.ts";

interface ToastMessage {
  readonly id: number;
  readonly title: string;
  readonly description?: string;
  readonly tone?: "default" | "danger";
}

const ToastContext = createContext<(message: Omit<ToastMessage, "id">) => void>(() => {});

let next = 0;

export function Toaster(props: { readonly children: ReactNode }) {
  const [messages, setMessages] = useState<ToastMessage[]>([]);
  const show = useCallback((message: Omit<ToastMessage, "id">) => {
    setMessages((list) => [...list.slice(-2), { ...message, id: next++ }]);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      <ToastPrimitive.Provider swipeDirection="right" duration={3500}>
        {props.children}
        {messages.map((m) => (
          <ToastPrimitive.Root
            key={m.id}
            data-toast=""
            onOpenChange={(open) => {
              if (!open) setMessages((list) => list.filter((x) => x.id !== m.id));
            }}
            className={cn(
              "animate-pop-in relative flex items-start gap-3 rounded-lg border bg-popover py-3 pr-9 pl-4 text-popover-foreground shadow-lg",
              m.tone === "danger" && "border-destructive/40",
            )}
          >
            <div className="flex flex-col gap-0.5">
              <ToastPrimitive.Title className={cn("text-sm font-medium", m.tone === "danger" && "text-destructive")}>
                {m.title}
              </ToastPrimitive.Title>
              {m.description !== undefined && (
                <ToastPrimitive.Description className="text-[0.8125rem] text-muted-foreground">
                  {m.description}
                </ToastPrimitive.Description>
              )}
            </div>
            <ToastPrimitive.Close
              aria-label="Dismiss"
              className="transition-quick absolute top-2.5 right-2.5 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <XIcon aria-hidden="true" size={14} />
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        ))}
        <ToastPrimitive.Viewport className="fixed right-0 bottom-0 z-[60] flex w-full max-w-sm flex-col gap-2 p-4 outline-none" />
      </ToastPrimitive.Provider>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

/** Copies text to the clipboard and confirms it with a toast; says so when the clipboard is refused. */
export function useCopy() {
  const toast = useToast();
  return useCallback(
    async (text: string, what: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast({ title: `${what} copied`, description: text });
      } catch {
        toast({ title: `Couldn't copy the ${what.toLowerCase()}`, description: text, tone: "danger" });
      }
    },
    [toast],
  );
}
