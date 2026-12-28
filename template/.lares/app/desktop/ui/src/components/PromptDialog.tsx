/**
 * Customization prompts (LARES-044, spec/ui.md "Customization prompts") in a dialog: the user describes what they
 * want, the dashboard shows the full prompt for their own agent and copies it. Nothing is sent anywhere, and the
 * dashboard still writes nothing to the vault.
 */
import { customizationPrompt, type PromptTarget, type VaultSnapshot } from "@lares/core";
import Sparkles from "lucide-react/icons/sparkles";
import { type ReactNode, useState } from "react";
import { useVault } from "../vault.tsx";
import { TextPromptDialog, type TextPromptSpec } from "./TextPromptDialog.tsx";
import { Button } from "./ui/button.tsx";

/** The hint in the "What do you want?" box: what to say depends on what the prompt is for. */
function placeholderFor(target: PromptTarget): string {
  return target.kind === "capture"
    ? "What would you like to remember?"
    : target.kind === "agenda-item"
      ? "What happened or changed?"
      : target.kind === "daily"
        ? "Anything to focus on?"
        : "For example: show what I spent per month on games";
}

/** What the dialog shows for a customization target: its title, its hint and the prompt for what the owner typed. */
export function promptSpec(snapshot: VaultSnapshot, target: PromptTarget): TextPromptSpec {
  return {
    // The title never depends on what the owner typed; only the text does.
    title: customizationPrompt(snapshot, target).title,
    placeholder: placeholderFor(target),
    build: (want) => customizationPrompt(snapshot, target, want).text,
  };
}

/** The dialog alone, controlled: for menu items. Renders nothing until the brain is read. */
export function PromptDialog(props: {
  readonly target: PromptTarget;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { state } = useVault();
  if (state.kind !== "ready") return null;
  return (
    <TextPromptDialog
      {...promptSpec(state.snapshot, props.target)}
      open={props.open}
      onOpenChange={props.onOpenChange}
    />
  );
}

/** A page action that opens a prompt dialog ("New view", "Add a date source", …). */
export function PromptButton(props: {
  readonly label: string;
  readonly target: PromptTarget;
  readonly icon?: ReactNode;
  readonly variant?: "default" | "outline";
}) {
  const [open, setOpen] = useState(false);
  return (
    <span data-customize="">
      <Button
        variant={props.variant ?? "outline"}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {props.icon ?? <Sparkles aria-hidden="true" size={16} strokeWidth={1.75} />}
        {props.label}
      </Button>
      <PromptDialog target={props.target} open={open} onOpenChange={setOpen} />
    </span>
  );
}
