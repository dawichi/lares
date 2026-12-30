/**
 * Says which folders the dashboard could not list, or listed only in part, so missing data never looks like no data.
 */
export function IncompleteData({
  folders = [],
  partial = [],
}: {
  readonly folders?: readonly string[] | undefined;
  /** Folders listed without some of their items; `""` is the vault root. */
  readonly partial?: readonly string[] | undefined;
}) {
  if (folders.length === 0 && partial.length === 0) return null;
  return (
    <div role="alert" className="mb-5 rounded-xl border border-destructive/40 bg-destructive/5 px-5 py-4">
      <p className="font-medium text-destructive">Some data is missing.</p>
      {folders.length > 0 && (
        <>
          <p className="mt-1 font-mono text-xs break-all text-muted-foreground">
            Folders that can't be read: {folders.join(", ")}
          </p>
          <p className="mt-1 text-muted-foreground">Nothing from them is shown, not even what was shown before.</p>
        </>
      )}
      {partial.length > 0 && (
        <>
          <p className="mt-1 font-mono text-xs break-all text-muted-foreground">
            Folders with items that can't be read: {partial.map((folder) => folder || "vault root").join(", ")}
          </p>
          <p className="mt-1 text-muted-foreground">
            The rest of each is shown. Views that use those items are incomplete.
          </p>
        </>
      )}
      <p className="mt-1 text-muted-foreground">Restore access, then press Refresh.</p>
    </div>
  );
}
