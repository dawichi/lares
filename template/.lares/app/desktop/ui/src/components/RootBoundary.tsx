/** The last resort: a failure outside every other boundary still says what happened instead of a blank window. */
import type { ReactNode } from "react";
import { ErrorBoundary } from "./ErrorBoundary.tsx";

export function RootFailure({ message }: { readonly message: string }) {
  return (
    <main role="alert" className="mx-auto max-w-xl px-6 py-16">
      <h1 className="text-lg font-semibold">The dashboard stopped working.</h1>
      <p className="mt-2 font-mono text-xs break-all text-muted-foreground">{message}</p>
      <p className="mt-2 text-muted-foreground">Nothing was changed: the dashboard only reads.</p>
      <button type="button" className="mt-4 rounded-md border px-3 py-1.5" onClick={() => window.location.reload()}>
        Reload
      </button>
    </main>
  );
}

export function RootBoundary({ children }: { readonly children: ReactNode }) {
  return <ErrorBoundary fallback={(message) => <RootFailure message={message} />}>{children}</ErrorBoundary>;
}
