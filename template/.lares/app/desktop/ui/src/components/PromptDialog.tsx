/**
 * Customization prompts (LARES-044, spec/ui.md "Customization prompts") in a dialog: the user describes what they
 * want, the dashboard shows the full prompt for their own agent and copies it. Nothing is sent anywhere, and the
 * dashboard still writes nothing to the vault.
 */
import { customizationPrompt, type PromptTarget } from "@lares/core";
import Sparkles from "lucide-react/icons/sparkles";
import { type ReactNode, useId, useRef, useState } from "react";
import { useVault } from "../vault.tsx";
import { Button } from "./ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog.tsx";
import { Textarea } from "./ui/input.tsx";

type Copy = "idle" | "copied" | "failed";

/** The dialog alone, controlled: for menu items. */
export function PromptDialog(props: {
  readonly target: PromptTarget;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { state } = useVault();
  const [want, setWant] = useState("");
  const [copy, setCopy] = useState<Copy>("idle");
  const output = useRef<HTMLTextAreaElement>(null);
  const wantId = useId();
  const promptId = useId();
  if (state.kind !== "ready") return null;
  const prompt = customizationPrompt(state.snapshot, props.target, want);

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt.text);
      setCopy("copied");
    } catch {
      // No clipboard access (an older webview, or a browser that refuses): select the text for a manual copy.
      output.current?.focus();
      output.current?.select();
      setCopy("failed");
    }
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        props.onOpenChange(open);
        if (!open) setCopy("idle");
      }}
    >
      <DialogContent data-prompt-dialog="">
        <DialogHeader>
          <DialogTitle>{prompt.title}</DialogTitle>
          <DialogDescription>
            A prompt for your own agent. The dashboard changes nothing and sends nothing: copy it and paste it into your
            agent.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={wantId} className="text-sm font-medium">
            What do you want? <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <Textarea
            id={wantId}
            value={want}
            onChange={(e) => {
              setWant(e.target.value);
              setCopy("idle");
            }}
            rows={2}
            placeholder={
              props.target.kind === "capture"
                ? "What would you like to remember?"
                : props.target.kind === "agenda-item"
                  ? "What happened or changed?"
                  : props.target.kind === "daily"
                    ? "Anything to focus on?"
                    : "For example: show what I spent per month on games"
            }
          />
        </div>
        <div className="flex min-h-0 flex-col gap-1.5">
          <label htmlFor={promptId} className="text-sm font-medium">
            The prompt
          </label>
          <Textarea
            id={promptId}
            ref={output}
            readOnly
            value={prompt.text}
            rows={12}
            data-prompt=""
            className="bg-muted/50 font-mono text-xs leading-relaxed"
          />
        </div>
        <DialogFooter>
          <span role="status" className="mr-auto text-sm text-muted-foreground">
            {copy === "copied"
              ? "Copied. Paste it into your agent."
              : copy === "failed"
                ? "Couldn't copy: the prompt is selected, copy it with your keyboard."
                : ""}
          </span>
          <Button onClick={copyPrompt}>Copy prompt</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
