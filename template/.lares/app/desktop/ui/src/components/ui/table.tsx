/** shadcn/ui Table (MIT, adapted): plain table markup with the Lares row styles. */
import type { ComponentProps } from "react";
import { useScrollFade } from "../../lib/use-scroll-fade.ts";
import { cn } from "../../lib/utils.ts";

export function Table({ className, ...props }: ComponentProps<"table">) {
  // A table wider than its card scrolls sideways under a soft fade on the edge with more columns.
  const fade = useScrollFade<HTMLDivElement>("x");
  return (
    <div ref={fade} className="relative w-full overflow-x-auto">
      <table className={cn("w-full caption-bottom border-collapse text-sm", className)} {...props} />
    </div>
  );
}

export function TableHeader({ className, ...props }: ComponentProps<"thead">) {
  return <thead className={cn("[&_tr]:border-b", className)} {...props} />;
}

export function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />;
}

export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return (
    <tr className={cn("transition-quick border-b border-border-faint hover:bg-accent/50", className)} {...props} />
  );
}

export function TableHead({ className, ...props }: ComponentProps<"th">) {
  return (
    <th
      className={cn(
        "h-9 px-3 text-left align-middle text-[0.6875rem] font-medium tracking-[0.07em] whitespace-nowrap text-muted-foreground uppercase",
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({ className, ...props }: ComponentProps<"td">) {
  return <td className={cn("h-(--row) px-3 align-middle whitespace-nowrap", className)} {...props} />;
}
