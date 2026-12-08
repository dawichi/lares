/**
 * A customization prompt (LARES-044, spec/ui.md "Customization prompts"): the user describes what they want, the
 * dashboard shows the full prompt for their own agent and copies it to the clipboard. Nothing is sent anywhere,
 * and the dashboard still writes nothing.
 */
import { customizationPrompt, type PromptTarget, type VaultSnapshot } from "@lares/core";
import { useId, useRef, useState } from "react";

type Copy = "idle" | "copied" | "failed";

export function CustomizeButton(props: {
  readonly label: string;
  readonly snapshot: VaultSnapshot;
  readonly target: PromptTarget;
}) {
  const [open, setOpen] = useState(false);
  const [want, setWant] = useState("");
  const [copy, setCopy] = useState<Copy>("idle");
  const output = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const prompt = customizationPrompt(props.snapshot, props.target, want);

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
    <div data-customize>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="transition-quick rounded-control border border-line bg-surface px-3 py-1 text-sm hover:border-accent"
      >
        {props.label}
      </button>
      {open && (
        <div id={id} className="mt-3 flex flex-col gap-3 rounded-panel border border-line bg-surface p-4">
          <p className="text-muted">
            This makes a prompt for your own agent. The dashboard doesn't change anything and sends nothing: copy the
            prompt and paste it into your agent.
          </p>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">What do you want? (optional)</span>
            <textarea
              value={want}
              onChange={(e) => {
                setWant(e.target.value);
                setCopy("idle");
              }}
              rows={2}
              className="rounded-control border border-line bg-bg px-2 py-1"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{prompt.title}: the prompt</span>
            <textarea
              ref={output}
              readOnly
              value={prompt.text}
              rows={12}
              data-prompt
              className="rounded-control border border-line bg-bg px-2 py-1 font-mono text-xs"
            />
          </label>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={copyPrompt}
              className="transition-quick rounded-control bg-accent px-3 py-1 text-sm text-surface"
            >
              Copy prompt
            </button>
            <span role="status" className="text-sm text-muted">
              {copy === "copied"
                ? "Copied. Paste it into your agent."
                : copy === "failed"
                  ? "Couldn't copy: the prompt is selected, copy it with your keyboard."
                  : ""}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
