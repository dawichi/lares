import { buildSnapshot, type DataIssue, readVaultFiles } from "@lares/core";
import { useEffect, useState } from "react";
import { TauriVaultReader } from "./tauri-reader.ts";

type State =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly name: string; readonly files: number; readonly issues: readonly DataIssue[] };

function vaultName(manifest: Readonly<Record<string, unknown>> | null): string {
  const vault = manifest?.["vault"] as Record<string, unknown> | undefined;
  return typeof vault?.["name"] === "string" ? vault["name"] : "Unnamed vault";
}

/** LARES-040's proof of the pipe: Rust reads, core validates, React shows. Views come in LARES-041. */
export function App() {
  const [state, setState] = useState<State>({ kind: "loading" });
  useEffect(() => {
    readVaultFiles(new TauriVaultReader())
      .then((files) => {
        const snapshot = buildSnapshot(files);
        setState({ kind: "ready", name: vaultName(snapshot.manifest), files: files.size, issues: snapshot.issues });
      })
      .catch((error: unknown) =>
        setState({ kind: "failed", message: error instanceof Error ? error.message : String(error) }),
      );
  }, []);

  switch (state.kind) {
    case "loading":
      return <main aria-busy="true">Reading the vault…</main>;
    case "failed":
      return (
        <main>
          <h1>The vault couldn't be read</h1>
          <p role="alert">{state.message}</p>
        </main>
      );
    case "ready": {
      const errors = state.issues.filter((i) => i.severity === "error").length;
      return (
        <main>
          <h1>{state.name}</h1>
          <p>
            {state.files} files read.{" "}
            {state.issues.length === 0
              ? "No data issues."
              : `${errors} errors and ${state.issues.length - errors} warnings in the data.`}
          </p>
        </main>
      );
    }
  }
}
