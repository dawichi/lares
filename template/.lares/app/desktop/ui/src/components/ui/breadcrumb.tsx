/** shadcn/ui Breadcrumb (MIT, adapted). */
import ChevronRight from "lucide-react/icons/chevron-right";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

export function Breadcrumb(props: ComponentProps<"nav">) {
  return <nav aria-label="Breadcrumb" {...props} />;
}

export function BreadcrumbList({ className, ...props }: ComponentProps<"ol">) {
  return (
    <ol
      className={cn("flex min-w-0 flex-wrap items-center gap-1.5 text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export function BreadcrumbItem({ className, ...props }: ComponentProps<"li">) {
  return <li className={cn("inline-flex min-w-0 items-center gap-1.5", className)} {...props} />;
}

export function BreadcrumbLink({ className, ...props }: ComponentProps<"a">) {
  return <a className={cn("transition-quick truncate hover:text-foreground", className)} {...props} />;
}

export function BreadcrumbPage({ className, ...props }: ComponentProps<"span">) {
  return <span aria-current="page" className={cn("truncate font-medium text-foreground", className)} {...props} />;
}

export function BreadcrumbSeparator(props: ComponentProps<"li">) {
  return (
    <li role="presentation" aria-hidden="true" {...props}>
      <ChevronRight size={14} />
    </li>
  );
}
