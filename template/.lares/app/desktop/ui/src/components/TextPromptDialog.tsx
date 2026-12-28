/**
 * The dialog behind every prompt the dashboard offers (LARES-044, spec/ui.md "Customization prompts"): the owner
 * describes what they want, sees the full prompt for their own agent and copies it. Nothing is sent anywhere and the
 * dashboard writes nothing to the Brain. One component owns the markup (the `data-prompt-dialog` and `data-prompt`
 * markers, the labels and the status line) and the copy flow, so the customization prompts (PromptDialog) and the
 * sidebar actions (SidebarAction) cannot drift apart.
 */
import { type RefObject, useId, useRef, useState } from "react";
import { Button } from "./ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog.tsx";
import { Textarea } from "./ui/input.tsx";

export type Copy = "idle" | "copied" | "failed";

/** What the status line under the prompt says. Empty until the owner copies. */
export function copyStatus(copy: Copy): string {
  return copy === "copied"
    ? "Copied. Paste it into your agent."
    : copy === "failed"
      ? "Couldn't copy: the prompt is selected, copy it with your keyboard."
      : "";
}

/**
 * Copies the prompt. Without clipboard access (an older webview, or a browser that refuses) it selects the text so
 * the owner can copy it with the keyboard, and says so ("failed").
 */
export async function copyPromptText(
  text: string,
  clipboard: { readonly writeText: (text: string) => Promise<void> },
  select: () => void,
): Promise<Copy> {
  try {
    await clipboard.writeText(text);
    return "copied";
  } catch {
    select();
    return "failed";
  }
}

/** What a prompt dialog shows. `build` returns the prompt for what the owner typed. */
export interface TextPromptSpec {
  readonly title: string;
  readonly placeholder: string;
  readonly build: (want: string) => string;
}

/** The dialog's contents, apart from its state, so the markup can be rendered without a portal. */
export function TextPromptBody(props: {
  readonly title: string;
  readonly placeholder: string;
  readonly want: string;
  readonly text: string;
  readonly copy: Copy;
  readonly output: RefObject<HTMLTextAreaElement | null>;
  readonly onWant: (want: string) => void;
  readonly onCopy: () => void;
}) {
  const wantId = useId();
  const promptId = useId();
  return (
    <>
      <DialogHeader>
        <DialogTitle>{props.title}</DialogTitle>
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
          value={props.want}
          onChange={(e) => props.onWant(e.target.value)}
          rows={2}
          placeholder={props.placeholder}
        />
      </div>
      <div className="flex min-h-0 flex-col gap-1.5">
        <label htmlFor={promptId} className="text-sm font-medium">
          The prompt
        </label>
        <Textarea
          id={promptId}
          ref={props.output}
          readOnly
          value={props.text}
          rows={12}
          data-prompt=""
          className="bg-muted/50 font-mono text-xs leading-relaxed"
        />
      </div>
      <DialogFooter>
        <span role="status" className="mr-auto text-sm text-muted-foreground">
          {copyStatus(props.copy)}
        </span>
        <Button onClick={props.onCopy}>Copy prompt</Button>
      </DialogFooter>
    </>
  );
}

/** The customization dialog for a prompt that is built from text: the same layout, markers and copy flow. */
export function TextPromptDialog(
  props: TextPromptSpec & { readonly open: boolean; readonly onOpenChange: (open: boolean) => void },
) {
  const [want, setWant] = useState("");
  const [copy, setCopy] = useState<Copy>("idle");
  const output = useRef<HTMLTextAreaElement>(null);
  const text = props.build(want);

  const copyPrompt = async () => {
    setCopy(
      await copyPromptText(text, navigator.clipboard, () => {
        output.current?.focus();
        output.current?.select();
      }),
    );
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
        <TextPromptBody
          title={props.title}
          placeholder={props.placeholder}
          want={want}
          text={text}
          copy={copy}
          output={output}
          onWant={(next) => {
            setWant(next);
            setCopy("idle");
          }}
          onCopy={copyPrompt}
        />
      </DialogContent>
    </Dialog>
  );
}
