/**
 * The dashboard's allow-list from manifest.yaml (`dashboard.allow`, LARES-040). The desktop app enforces it in
 * Rust (desktop/vault-access); this only reads it so `lares dashboard` can pass it at launch.
 * Default: ["."], the whole vault except sources/ (each sources/ subfolder is opted in by name).
 */
export const DEFAULT_DASHBOARD_ALLOW: readonly string[] = ["."];

export type DashboardConfigResult =
  | { readonly ok: true; readonly allow: readonly string[] }
  | { readonly ok: false; readonly message: string };

export function parseDashboardConfig(manifest: Readonly<Record<string, unknown>> | null): DashboardConfigResult {
  const section = manifest?.["dashboard"];
  if (section === undefined || section === null) return { ok: true, allow: DEFAULT_DASHBOARD_ALLOW };
  if (typeof section !== "object" || Array.isArray(section))
    return { ok: false, message: "dashboard must be a mapping" };
  const allow = (section as Record<string, unknown>)["allow"];
  if (allow === undefined) return { ok: true, allow: DEFAULT_DASHBOARD_ALLOW };
  if (!Array.isArray(allow) || allow.length === 0 || !allow.every((a) => typeof a === "string" && a !== "")) {
    return { ok: false, message: "dashboard.allow must be a non-empty list of vault-relative folders" };
  }
  return { ok: true, allow: allow as string[] };
}
