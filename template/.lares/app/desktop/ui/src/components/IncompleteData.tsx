/** Says which folders the dashboard could not list, so missing data never looks like no data. */
export function IncompleteData({ folders = [] }: { readonly folders?: readonly string[] | undefined }) {
  if (folders.length === 0) return null;
  return (
    <div role="alert" className="mb-5 rounded-xl border border-destructive/40 bg-destructive/5 px-5 py-4">
      <p className="font-medium text-destructive">Some data is missing.</p>
      <p className="mt-1 font-mono text-xs break-all text-muted-foreground">
        Folders that can't be read: {folders.join(", ")}
      </p>
      <p className="mt-1 text-muted-foreground">
        Nothing from them is shown, not even what was shown before. Restore access, then press Refresh.
      </p>
    </div>
  );
}
