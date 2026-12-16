import type { ReactNode } from "react";

/** Stable replacement point for the owner's dashboard. The stock page is optional. */
export function Surface({ children }: { readonly children: ReactNode }) {
  return <>{children}</>;
}
