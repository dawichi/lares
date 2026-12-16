/**
 * Settings (spec/ui.md, Settings): quick UI preferences, saved by the app on this computer, outside the vault.
 * Each one can also become a prompt for the user's agent to save it in the vault (`dashboard.preferences` in
 * `.lares/manifest.yaml`), which the dashboard only reads.
 */
import { PREFERENCES, type PreferenceKey, type Preferences } from "@lares/core";
import Ellipsis from "lucide-react/icons/ellipsis";
import Monitor from "lucide-react/icons/monitor";
import Moon from "lucide-react/icons/moon";
import RotateCcw from "lucide-react/icons/rotate-ccw";
import Save from "lucide-react/icons/save";
import Sun from "lucide-react/icons/sun";
import { type ReactNode, useState } from "react";
import { PageHeader, Segmented, type SegmentOption } from "../components/common.tsx";
import { PromptButton, PromptDialog } from "../components/PromptDialog.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { formatDate } from "../dates.ts";
import { useSettings } from "../settings.tsx";
import { useVault } from "../vault.tsx";

const EXAMPLE_DATE = "2026-12-08";

const LABELS: { readonly [K in PreferenceKey]: Readonly<Record<Preferences[K], string>> } = {
  theme: { system: "System", light: "Light", dark: "Dark" },
  density: { comfortable: "Comfortable", compact: "Compact" },
  date_format: {
    iso: formatDate(EXAMPLE_DATE, "iso"),
    "day-month": formatDate(EXAMPLE_DATE, "day-month"),
    "month-day": formatDate(EXAMPLE_DATE, "month-day"),
  },
  week_start: { monday: "Monday", sunday: "Sunday" },
  agenda_view: { list: "List", board: "Board", calendar: "Calendar" },
  agenda_range: { "7": "7 days", "30": "30 days", "90": "90 days" },
  source_references: { hidden: "Hidden", shown: "Shown" },
};

const ICONS: Partial<Record<string, ReactNode>> = {
  system: <Monitor aria-hidden="true" />,
  light: <Sun aria-hidden="true" />,
  dark: <Moon aria-hidden="true" />,
};

const DESCRIPTIONS: Record<PreferenceKey, string> = {
  theme: "Light or dark, or follow the system. Both meet WCAG AA contrast.",
  density: "The height of list and table rows.",
  date_format: "How dates are written everywhere in the dashboard.",
  week_start: "The first column of the Agenda calendar.",
  agenda_view: "What the Agenda opens with.",
  agenda_range: "How far ahead the Agenda list and board look.",
  source_references: "Show file and line references (loops.md:10) in rows. They are always in each row's menu.",
};

const GROUPS: readonly { readonly title: string; readonly keys: readonly PreferenceKey[] }[] = [
  { title: "Appearance", keys: ["theme", "density"] },
  { title: "Dates", keys: ["date_format", "week_start"] },
  { title: "Agenda", keys: ["agenda_view", "agenda_range"] },
  { title: "Details", keys: ["source_references"] },
];

function Preference<K extends PreferenceKey>(props: { readonly name: K }) {
  const { preferences, local, vault, set } = useSettings();
  const [prompt, setPrompt] = useState(false);
  const { name } = props;
  const values = PREFERENCES[name].values as unknown as readonly Preferences[K][];
  const options: SegmentOption<Preferences[K]>[] = values.map((value) => ({
    value,
    label: LABELS[name][value],
    ...(ICONS[value] !== undefined ? { icon: ICONS[value] } : {}),
  }));
  const vaultValue = vault[name];
  const localValue = local[name];
  return (
    <li
      className="grid gap-x-6 gap-y-3 border-b px-5 py-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_auto_2rem] md:items-center"
      data-preference={name}
    >
      <div className="min-w-0">
        <p className="font-medium">{PREFERENCES[name].label}</p>
        <p className="text-[0.8125rem] text-muted-foreground">{DESCRIPTIONS[name]}</p>
        {(vaultValue !== undefined || localValue !== undefined) && (
          <p className="mt-1.5 flex flex-wrap gap-1.5">
            {vaultValue !== undefined && (
              <Badge tone="outline" className="font-normal">
                Vault default: {LABELS[name][vaultValue as Preferences[K]]}
              </Badge>
            )}
            {localValue !== undefined && (
              <Badge tone="primary" className="font-normal">
                Set on this computer
              </Badge>
            )}
          </p>
        )}
      </div>
      <Segmented
        label={PREFERENCES[name].label}
        size="sm"
        value={preferences[name] as Preferences[K]}
        onChange={(value) => set(name, value)}
        options={options}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`More for ${PREFERENCES[name].label}`}>
            <Ellipsis aria-hidden="true" size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setPrompt(true)}>
            <Save aria-hidden="true" />
            Save to the vault…
          </DropdownMenuItem>
          <DropdownMenuItem disabled={localValue === undefined} onSelect={() => set(name, undefined)}>
            <RotateCcw aria-hidden="true" />
            {vaultValue !== undefined ? "Use the vault default" : "Reset to default"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PromptDialog
        target={{ kind: "preferences", values: { [name]: preferences[name] } }}
        open={prompt}
        onOpenChange={setPrompt}
      />
    </li>
  );
}

export function SettingsPage() {
  const { preferences, vaultIgnored, persistence } = useSettings();
  const { state } = useVault();
  return (
    <>
      <PageHeader
        title="Settings"
        description="Saved on this computer, outside the vault"
        lead="Save them to the vault to version them with it: each setting's menu, or Save all."
        actions={
          state.kind === "ready" ? (
            <PromptButton
              label="Save all to the vault"
              icon={<Save aria-hidden="true" size={16} strokeWidth={1.75} />}
              target={{ kind: "preferences", values: preferences }}
            />
          ) : undefined
        }
      />
      <div className="flex flex-col gap-6">
        <Card className="grid gap-3 p-5">
          <h2 className="font-semibold">Make this space yours</h2>
          <p className="text-sm text-muted-foreground">
            Ask your agent to change the name, start page, menus or the entire layout. Your vault keeps working without
            this dashboard.
          </p>
          <div className="flex flex-wrap gap-2">
            <PromptButton label="Personalize" target={{ kind: "personalize" }} />
            <PromptButton label="Review my workflow" target={{ kind: "evolve" }} />
          </div>
          <p className="text-xs text-muted-foreground">Built on Lares · Nothing is sent when you open a prompt.</p>
        </Card>
        {GROUPS.map((group) => (
          <section key={group.title} aria-labelledby={`settings-${group.title}`}>
            <h2 id={`settings-${group.title}`} className="mb-2.5 text-sm font-semibold">
              {group.title}
            </h2>
            <Card className="overflow-hidden">
              <ul>
                {group.keys.map((key) => (
                  <Preference key={key} name={key} />
                ))}
              </ul>
            </Card>
          </section>
        ))}
        <div className="flex flex-col gap-1 text-[0.8125rem] text-muted-foreground">
          <p role="status" data-settings-status="">
            {persistence === "failed"
              ? "Couldn't save on this computer: your choices apply until the dashboard closes."
              : persistence === "saved"
                ? "Saved on this computer."
                : "Changes are saved on this computer as you make them."}
          </p>
          {vaultIgnored.length > 0 && (
            <p>
              The vault's <code className="font-mono">dashboard.preferences</code> has values the dashboard ignores:{" "}
              {vaultIgnored.join(", ")}.
            </p>
          )}
        </div>
      </div>
    </>
  );
}
