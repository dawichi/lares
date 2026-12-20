export type BrainScope = { readonly kind: "ready"; readonly id: string } | { readonly kind: "unavailable" };

export function validatedBrainScope(value: unknown): BrainScope {
  return typeof value === "string" && /^[0-9a-f]{16}$/.test(value)
    ? { kind: "ready", id: value }
    : { kind: "unavailable" };
}
