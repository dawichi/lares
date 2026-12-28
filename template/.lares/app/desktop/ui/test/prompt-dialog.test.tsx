/**
 * The prompt dialogs share one component (TextPromptDialog): the customization prompts (PromptDialog) and the sidebar
 * actions (SidebarAction) differ only in what they hand it. These tests pin the markup, the copy flow and what each
 * caller passes. Fictional data only; nothing here reads a real brain or the clipboard.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { buildSnapshot, type PromptTarget, type VaultPath } from "@lares/core";
import { type ReactElement, type ReactNode, useRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// ipc.ts decides desktop or web from the page's origin when it loads (vault.tsx imports it).
interface Stub {
  window?: unknown;
}
const stub = globalThis as Stub;
const before = stub.window;
stub.window = { location: { protocol: "tauri:", host: "localhost", hash: "" } };
const shared = await import("../src/components/TextPromptDialog.tsx");
const prompt = await import("../src/components/PromptDialog.tsx");
const sidebar = await import("../src/components/SidebarAction.tsx");
const { Dialog } = await import("../src/components/ui/dialog.tsx");
const { VaultContext } = await import("../src/vault.tsx");
afterAll(() => {
  if (before === undefined) delete stub.window;
  else stub.window = before;
});

const html = (node: ReactElement) => renderToStaticMarkup(node);
const snapshot = buildSnapshot(new Map<VaultPath, string>());

type Copy = "idle" | "copied" | "failed";

/** The dialog's contents with the markup of an open dialog (the portal itself renders nothing without a browser). */
function Body(props: { readonly copy: Copy; readonly want: string; readonly text: string }) {
  const output = useRef<HTMLTextAreaElement>(null);
  return (
    <Dialog open>
      <shared.TextPromptBody
        title="Review the day"
        placeholder="Anything to focus on?"
        want={props.want}
        text={props.text}
        copy={props.copy}
        output={output}
        onWant={() => {}}
        onCopy={() => {}}
      />
    </Dialog>
  );
}

/** Calls PromptDialog inside a render so its hooks have a component; `seen` is the element it would show. */
function Capture(props: { readonly seen: { element: ReactNode } }) {
  props.seen.element = prompt.PromptDialog({ target: { kind: "capture" }, open: true, onOpenChange: () => {} });
  return null;
}

describe("TextPromptBody", () => {
  const body = (over: { copy?: Copy; want?: string; text?: string } = {}) =>
    html(<Body copy={over.copy ?? "idle"} want={over.want ?? ""} text={over.text ?? "Run lares today --json."} />);

  test("shows the title, the notice that nothing is sent, and the labelled fields", () => {
    const out = body();
    expect(out).toContain("Review the day");
    expect(out).toContain("The dashboard changes nothing and sends nothing");
    expect(out).toContain("What do you want?");
    expect(out).toContain("(optional)");
    expect(out).toContain("The prompt");
    expect(out).toContain('placeholder="Anything to focus on?"');
    expect(out).toContain("Copy prompt");
  });

  test("the prompt box is read-only, marked data-prompt, and carries the text", () => {
    const out = body({ text: "Keep this in my brain." });
    expect(out).toMatch(/<textarea[^>]*readOnly=""[^>]*data-prompt=""[^>]*>Keep this in my brain\.<\/textarea>/);
  });

  test("each label points at its own textarea, and the ids differ", () => {
    const out = body();
    const labels = [...out.matchAll(/<label for="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toHaveLength(2);
    expect(labels[0]).not.toBe(labels[1]);
    for (const id of labels) expect(out).toMatch(new RegExp(`<textarea[^>]*id="${id}"`));
  });

  test("the typed want is shown in the first box", () => {
    expect(body({ want: "Plan the week" })).toContain(">Plan the week</textarea>");
  });

  test("the status line is a live region that says nothing until the owner copies", () => {
    expect(body()).toMatch(/<span role="status"[^>]*><\/span>/);
    expect(body({ copy: "copied" })).toContain("Copied. Paste it into your agent.");
    expect(body({ copy: "failed" })).toContain(
      "Couldn&#x27;t copy: the prompt is selected, copy it with your keyboard.",
    );
  });
});

describe("copyPromptText", () => {
  test("copies the text and reports it", async () => {
    const written: string[] = [];
    let selected = 0;
    const result = await shared.copyPromptText(
      "the prompt",
      {
        writeText: (t) => {
          written.push(t);
          return Promise.resolve();
        },
      },
      () => {
        selected += 1;
      },
    );
    expect(result).toBe("copied");
    expect(written).toEqual(["the prompt"]);
    expect(selected).toBe(0);
  });

  test("a refused write selects the text for a manual copy", async () => {
    let selected = 0;
    const refuse = { writeText: () => Promise.reject(new Error("no")) };
    const result = await shared.copyPromptText("the prompt", refuse, () => {
      selected += 1;
    });
    expect(result).toBe("failed");
    expect(selected).toBe(1);
  });

  test("a webview without a clipboard falls back the same way", async () => {
    let selected = 0;
    const none = undefined as unknown as { writeText: (t: string) => Promise<void> };
    const result = await shared.copyPromptText("the prompt", none, () => {
      selected += 1;
    });
    expect(result).toBe("failed");
    expect(selected).toBe(1);
  });

  test("the status line is empty while idle", () => {
    expect(shared.copyStatus("idle")).toBe("");
  });
});

describe("PromptDialog", () => {
  const spec = (target: PromptTarget) => prompt.promptSpec(snapshot, target);

  test("the hint depends on what the prompt is for", () => {
    expect(spec({ kind: "capture" }).placeholder).toBe("What would you like to remember?");
    expect(spec({ kind: "daily" }).placeholder).toBe("Anything to focus on?");
    expect(spec({ kind: "personalize" }).placeholder).toBe("For example: show what I spent per month on games");
    expect(spec({ kind: "new-view", placement: "page" }).placeholder).toBe(
      "For example: show what I spent per month on games",
    );
  });

  test("the title is the prompt's own, whatever was typed", () => {
    expect(spec({ kind: "capture" }).title).toBe("Capture a thought");
    expect(spec({ kind: "daily" }).title).toBe("Review the day");
    expect(spec({ kind: "new-view", placement: "page" }).title).toBe("New view");
  });

  test("the prompt follows the typed want, trimmed, and a blank want is the conditional fallback", () => {
    const capture = spec({ kind: "capture" });
    expect(capture.build("")).toContain("Ask me what I want to remember.");
    expect(capture.build("   ")).toContain("Ask me what I want to remember.");
    expect(capture.build("  a note about tea  ")).toContain("My note: a note about tea");
    expect(capture.build("a note about tea")).not.toContain("Ask me what I want to remember.");
    const daily = spec({ kind: "daily" });
    expect(daily.build("Focus on the garden").split("\n")).toContain("Focus on the garden");
    expect(daily.build("Focus on the garden")).not.toBe(daily.build(""));
    expect(daily.build("  ")).toBe(daily.build(""));
  });

  const shown = (state: unknown): ReactNode => {
    const seen: { element: ReactNode } = { element: "unset" };
    html(
      <VaultContext.Provider value={{ state: state as never, reload: () => {} }}>
        <Capture seen={seen} />
      </VaultContext.Provider>,
    );
    return seen.element;
  };

  test("renders nothing until the brain is read", () => {
    expect(shown({ kind: "loading" })).toBeNull();
    expect(shown({ kind: "failed", message: "x" })).toBeNull();
  });

  test("once read, it hands the shared dialog the spec, open state and close handler", () => {
    const el = shown({ kind: "ready", snapshot }) as ReactElement<Record<string, unknown>>;
    expect(el.type).toBe(shared.TextPromptDialog);
    expect(el.props["title"]).toBe("Capture a thought");
    expect(el.props["placeholder"]).toBe("What would you like to remember?");
    expect(el.props["open"]).toBe(true);
    expect(typeof el.props["build"]).toBe("function");
    expect(typeof el.props["onOpenChange"]).toBe("function");
  });

  test("a closed dialog leaves only the page action behind", () => {
    const out = html(
      <VaultContext.Provider value={{ state: { kind: "ready", snapshot } as never, reload: () => {} }}>
        <prompt.PromptButton label="New view" target={{ kind: "new-view", placement: "page" }} />
      </VaultContext.Provider>,
    );
    expect(out).toContain("data-customize");
    expect(out).toContain('aria-haspopup="dialog"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain("New view");
    expect(out).not.toContain("data-prompt-dialog");
  });
});

describe("SidebarAction shares the dialog", () => {
  test("re-exports the same component the views import", () => {
    expect(sidebar.TextPromptDialog).toBe(shared.TextPromptDialog);
  });

  test("the page action keeps its accessible name and its dialog flags", () => {
    const out = html(<sidebar.SidebarAction route="areas/car" label="Car" action="pin" />);
    expect(out).toContain('aria-label="Pin to sidebar: Car"');
    expect(out).toContain('aria-haspopup="dialog"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain("data-prompt-dialog");
  });
});
