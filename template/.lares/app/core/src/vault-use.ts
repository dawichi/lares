/**
 * What a vault is for (ADR 0020): personal, freelance, work, or a mix. `/setup` asks it first and records it in
 * manifest.yaml (`vault.use`). It only shapes the starting text: the router's opening line, the areas suggested
 * to the agent, an example fact and the modules worth offering. Nothing else in Lares depends on it, and the
 * owner can change it at any time. Pure, so it is unit-tested (test/vault-use.test.ts).
 */

export const VAULT_USES = ["personal", "freelance", "work", "mix"] as const;
export type VaultUse = (typeof VAULT_USES)[number];

export interface SuggestedArea {
  /** The folder name under `areas/`. */
  readonly name: string;
  readonly purpose: string;
}

export interface UseProfile {
  readonly use: VaultUse;
  readonly label: string;
  /** Completes "This is a Lares vault: …". */
  readonly purpose: string;
  readonly suggestedAreas: readonly SuggestedArea[];
  /** One fact the owner might tell their agent, to show the shape of a daily write. */
  readonly exampleFact: string;
  /** Upstream modules worth offering for this use (opt-in: none is installed unless the owner says so). */
  readonly suggestedModules: readonly string[];
}

const PERSONAL_AREAS: readonly SuggestedArea[] = [
  { name: "finances", purpose: "accounts, bills, budget" },
  { name: "home", purpose: "rent or mortgage, repairs, appliances" },
  { name: "health", purpose: "appointments, prescriptions, records" },
  { name: "documents", purpose: "an index of IDs, contracts and certificates (references, never the numbers)" },
  { name: "journal", purpose: "dated reflections" },
];

const WORK_AREAS: readonly SuggestedArea[] = [
  { name: "projects", purpose: "one note per project: goals, status, decisions" },
  { name: "meetings", purpose: "dated notes and the actions that came out of them" },
  { name: "people", purpose: "one-to-one notes and who owns what" },
  { name: "tickets", purpose: "a dataset of the tickets you follow, synced by hand from your tracker" },
];

const PROFILES: Readonly<Record<VaultUse, UseProfile>> = {
  personal: {
    use: "personal",
    label: "Personal",
    purpose: "one person's life",
    suggestedAreas: PERSONAL_AREAS,
    exampleFact: "renewed the car insurance, 2026-12-01, 412.00 EUR",
    suggestedModules: ["finance-ledger", "media-log"],
  },
  freelance: {
    use: "freelance",
    label: "Freelance",
    purpose: "one person's freelance practice",
    suggestedAreas: [
      { name: "clients", purpose: "one note per client: contacts, terms, history" },
      { name: "projects", purpose: "scope, milestones and deliveries" },
      { name: "invoices", purpose: "issued and paid invoices, due dates" },
      { name: "admin", purpose: "taxes, insurance, contracts" },
      { name: "tickets", purpose: "a dataset of client tickets, synced by hand from their tracker" },
    ],
    exampleFact: "sent invoice 2026-014 to the client on 2026-12-10, due 2027-01-09",
    suggestedModules: ["finance-ledger"],
  },
  work: {
    use: "work",
    label: "Work",
    purpose: "one person's work notes",
    suggestedAreas: WORK_AREAS,
    exampleFact: "the release review moved to 2026-12-15; I own the checklist",
    suggestedModules: [],
  },
  mix: {
    use: "mix",
    label: "Personal and work",
    purpose: "one person's life and work",
    suggestedAreas: [...PERSONAL_AREAS.slice(0, 3), ...WORK_AREAS.slice(0, 3)],
    exampleFact: "dentist on 2026-12-18 at 09:30; moved the project sync to the afternoon",
    suggestedModules: ["finance-ledger"],
  },
};

export function isVaultUse(value: unknown): value is VaultUse {
  return typeof value === "string" && (VAULT_USES as readonly string[]).includes(value);
}

export function useProfile(use: VaultUse): UseProfile {
  return PROFILES[use];
}

/** A BCP 47 language tag such as `en`, `es` or `pt-BR` (the shape only; the agent interprets it). */
export const LANGUAGE_TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** The language's English name for the router (`es` → `Spanish (es)`), or the tag itself. */
export function languageName(tag: string): string {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(tag);
    return name !== undefined && name !== tag ? `${name} (${tag})` : tag;
  } catch {
    return tag;
  }
}

/** The placeholders the vault template (`template/vault/`) uses beyond the vault name, date and areas. */
export function useTemplateVars(use: VaultUse, language: string): Record<string, string> {
  const profile = useProfile(use);
  return {
    "vault-purpose": profile.purpose,
    "vault-use": profile.label.toLowerCase(),
    language: languageName(language),
    "example-fact": profile.exampleFact,
    "suggested-areas": profile.suggestedAreas.map((a) => `- \`areas/${a.name}/\`: ${a.purpose}`).join("\n"),
  };
}
