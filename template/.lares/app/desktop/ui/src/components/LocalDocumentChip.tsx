/**
 * A local document linked from Markdown as a compact chip (spec/ui.md, Links): a file icon and the real file name.
 * Only the desktop app draws it. Activating it (click, Enter or Space on the button) asks the app to open the file
 * with the system's own viewer (`open_local_document`, checked again in Rust); the dashboard never reads, previews
 * or loads the file. A self-test run opens nothing: the command answers `false`, and the chip marks itself
 * `data-document-checked` so the walkthrough can observe the request. A refusal shows one generic message.
 */
import FileImage from "lucide-react/icons/file-image";
import FileText from "lucide-react/icons/file-text";
import { useState } from "react";
import { invoke } from "../ipc.ts";
import { documentFileName, localDocumentKind, openLocalDocument } from "../lib/local-documents.ts";
import { cn } from "../lib/utils.ts";
import { useToast } from "./ui/toast.tsx";

type State = "idle" | "checked" | "failed";

export function LocalDocumentChip(props: { readonly path: string; readonly className?: string }) {
  const toast = useToast();
  const [state, setState] = useState<State>("idle");
  const name = documentFileName(props.path);
  const Icon = localDocumentKind(props.path) === "image" ? FileImage : FileText;
  const open = () => {
    void openLocalDocument(props.path, invoke).then((result) => {
      setState(result === "checked" ? "checked" : result === "failed" ? "failed" : "idle");
      if (result === "failed")
        toast({
          title: "Couldn't open the document",
          description: "It may have moved or can't be opened.",
          tone: "danger",
        });
    });
  };
  return (
    <button
      type="button"
      aria-label={`Open ${name}`}
      data-local-document={props.path}
      {...(state === "checked" ? { "data-document-checked": "" } : {})}
      {...(state === "failed" ? { "data-document-failed": "" } : {})}
      onClick={open}
      className={cn(
        "mx-0.5 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border bg-muted/60 px-1.5 py-px align-baseline font-mono text-[0.8em] leading-5 text-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
        props.className,
      )}
    >
      <Icon aria-hidden="true" size={14} strokeWidth={2} />
      <span className="truncate">{name}</span>
    </button>
  );
}
