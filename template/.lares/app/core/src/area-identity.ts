/** The stock status schema's presentation choices. A vault can enforce a different enum. */
export const AREA_ICONS = [
  "briefcase",
  "wallet",
  "piggy-bank",
  "house",
  "car",
  "gamepad-2",
  "book-open",
  "notebook-pen",
  "folder-kanban",
  "heart-pulse",
  "dumbbell",
  "graduation-cap",
  "plane",
  "users",
  "baby",
  "paw-print",
  "utensils",
  "music",
  "camera",
  "code",
  "landmark",
  "shopping-cart",
  "sprout",
  "palette",
  "bike",
  "laptop",
  "monitor",
  "globe",
  "map-pin",
  "calendar",
  "clock",
  "file-text",
  "receipt",
  "folder",
  "star",
  "target",
  "trophy",
  "mountain",
  "coffee",
  "gift",
  "wrench",
  "lightbulb",
  "building-2",
  "languages",
  "trees",
] as const;

export const AREA_COLORS = ["blue", "amber", "green", "rose", "violet", "teal"] as const;

export function stockAreaEnum(schema: Readonly<Record<string, unknown>>, field: string): boolean {
  const values = field === "icon" ? AREA_ICONS : field === "color" ? AREA_COLORS : null;
  if (!values) return false;
  const properties = schema["properties"] as Record<string, { enum?: unknown }> | undefined;
  const choices = properties?.[field]?.enum;
  return Array.isArray(choices) && choices.length === values.length && values.every((value) => choices.includes(value));
}
