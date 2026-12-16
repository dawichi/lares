/** A local label, never a command, vault id, bundle id, remote or source of agent instructions. */
export function validAppName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value === value.trim() &&
    Array.from(value).length <= 48 &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]*$/u.test(value)
  );
}

export function appDisplayName(manifest: unknown): string {
  const name = (manifest as { dashboard?: { app_name?: unknown } } | null)?.dashboard?.app_name;
  return validAppName(name) ? name : "Lares";
}
