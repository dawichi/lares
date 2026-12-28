/**
 * Self-test for inline code, numbered lists and parenthesised links in rendered Markdown (markdown.tsx, issue 22): what
 * a unit test over static markup cannot see, the colours the real stylesheet gives in each theme. It renders the real
 * `Markdown` component with React into a temporary, invisible fixture in the live document, reads computed styles
 * and the DOM, and removes the fixture again. It reads nothing from the vault and writes nothing; the theme is
 * switched through `data-theme` on <html> for the duration of a synchronous read and put back as it was, so nothing
 * is painted in between. `checkMarkdownCodeAndLists()` is meant to be called by the built web and desktop walkthrough
 * (self-test.ts), like `checkMarkdownWidths()`.
 */
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Markdown } from "./markdown.tsx";

export interface MarkdownCodeCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

const CODE_NOTE = [
  "Run `lares doctor` before the **bold `code`** line.",
  "",
  "```",
  "fenced `block`",
  "```",
  "",
  "See [Ticket](https://github.com/example-org/example-repo/issues/12) and `after`.",
].join("\n");

const WIKI = "https://en.wikipedia.org/wiki/Rust_(programming_language)";

interface Fixture {
  readonly stage: HTMLElement;
  readonly dispose: () => void;
}

/** Out of sight and out of reach, but in the document, so the real stylesheet applies. */
function mount(node: ReactNode): Fixture {
  const host = document.createElement("div");
  host.setAttribute("data-markdown-code-fixture", "");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;top:0;left:-20000px;width:600px;visibility:hidden;pointer-events:none;";
  const stage = document.createElement("div");
  host.append(stage);
  document.body.append(host);
  const root = createRoot(stage);
  flushSync(() => root.render(node));
  return {
    stage,
    dispose: () => {
      flushSync(() => root.unmount());
      host.remove();
    },
  };
}

/** Renders `text`, runs `read` on it and always removes the fixture; a problem is a string, none is null. */
function inFixture(text: string, read: (stage: HTMLElement) => string | null): string | null {
  const fixture = mount(<Markdown text={text} />);
  try {
    return read(fixture.stage);
  } finally {
    fixture.dispose();
  }
}

/** The computed colour of `var(--code)` as the browser writes it, so it compares with a computed `color`. */
function accentColour(stage: HTMLElement): string {
  const probe = document.createElement("span");
  probe.style.color = "var(--code)";
  stage.append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}

/** Runs `read` with `data-theme` set to `theme`, then restores the attribute exactly. */
function inTheme<T>(theme: "light" | "dark", read: () => T): T {
  const root = document.documentElement;
  const before = root.getAttribute("data-theme");
  root.setAttribute("data-theme", theme);
  try {
    return read();
  } finally {
    if (before === null) root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", before);
  }
}

const TRANSPARENT = new Set(["transparent", "rgba(0, 0, 0, 0)", "color(srgb 0 0 0 / 0)"]);

function result(name: string, problem: string | null, ok: string): MarkdownCodeCheck {
  return { name, ok: problem === null, detail: problem ?? ok };
}

function run(name: string, ok: string, check: () => string | null): MarkdownCodeCheck {
  try {
    return result(name, check(), ok);
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/** The computed `color`, `background-color` and corner radius of the first inline code in the fixture, per theme. */
function codeStyle(stage: HTMLElement) {
  const code = stage.querySelector<HTMLElement>("code.md-code");
  if (code === null) return null;
  const style = getComputedStyle(code);
  return {
    color: style.color,
    background: style.backgroundColor,
    radius: Number.parseFloat(style.borderTopLeftRadius),
    accent: accentColour(stage),
  };
}

export async function checkMarkdownCodeAndLists(): Promise<MarkdownCodeCheck[]> {
  await document.fonts?.ready;
  const checks: MarkdownCodeCheck[] = [];

  checks.push(
    run(
      "inline code has the accent colour, a tinted background and rounded corners, in both themes",
      "teal text on a faint tint, light and dark",
      () =>
        inFixture(CODE_NOTE, (stage) => {
          const colours: string[] = [];
          for (const theme of ["light", "dark"] as const) {
            const style = inTheme(theme, () => codeStyle(stage));
            if (style === null) return "no inline code rendered";
            if (style.color !== style.accent) return `${theme}: text is ${style.color}, not --code (${style.accent})`;
            if (TRANSPARENT.has(style.background)) return `${theme}: the background is ${style.background}`;
            if (!(style.radius > 0)) return `${theme}: the corners are square`;
            colours.push(style.color);
          }
          return colours[0] === colours[1] ? "light and dark use the same colour" : null;
        }),
    ),
  );

  checks.push(
    run(
      "inline code is drawn for every span, in bold and beside a link, and for no fenced line",
      "three spans, one inside <strong>",
      () =>
        inFixture(CODE_NOTE, (stage) => {
          const spans = stage.querySelectorAll("code.md-code").length;
          if (spans !== 3) return `${spans} inline code spans, expected 3`;
          if (stage.querySelector("strong > code.md-code") === null) return "no code inside bold";
          if (stage.querySelector("pre .md-code, pre code") !== null) return "a fenced block holds inline code";
          return null;
        }),
    ),
  );

  checks.push(
    run(
      "a fenced block and a link chip keep their own colours, not the code accent",
      "<pre> and chip differ from inline code",
      () =>
        inFixture(CODE_NOTE, (stage) => {
          const code = codeStyle(stage);
          const pre = stage.querySelector("pre");
          const chip = stage.querySelector<HTMLElement>("[data-external-link]");
          if (code === null || pre === null || chip === null) return "a code, <pre> or chip was not rendered";
          if (chip.querySelector(".md-code") !== null) return "a chip holds inline code";
          const preStyle = getComputedStyle(pre);
          if (preStyle.color === code.color) return `<pre> text uses the accent ${code.color}`;
          if (preStyle.backgroundColor === code.background) return "<pre> has the inline tint as its background";
          if (getComputedStyle(chip).color === code.color) return `the chip's text uses the accent ${code.color}`;
          return null;
        }),
    ),
  );

  checks.push(
    run("a list that starts at 3 or at a year keeps its number", "start 3 and start 2026", () =>
      inFixture("3. Three\n4. Four", (stage) => {
        const list = stage.querySelector<HTMLOListElement>("ol");
        if (list === null || list.start !== 3) return `the list starts at ${list?.start ?? "nothing"}, expected 3`;
        return inFixture("2026. Was a good year", (year) => {
          const first = year.querySelector<HTMLOListElement>("ol");
          return first?.start === 2026 ? null : `the year list starts at ${first?.start ?? "nothing"}`;
        });
      }),
    ),
  );

  checks.push(
    run("steps separated by blank lines are one list of three", "one <ol>, three <li>", () =>
      inFixture("1. First\n\n2. Second\n\n3. Third", (stage) => {
        const lists = stage.querySelectorAll("ol");
        const items = stage.querySelectorAll("ol > li").length;
        if (lists.length !== 1 || items !== 3) return `${lists.length} lists and ${items} items, expected 1 and 3`;
        return lists[0]?.start === 1 ? null : `the list starts at ${lists[0]?.start}`;
      }),
    ),
  );

  checks.push(
    run("a link whose address holds parentheses is one chip to the whole address", "one chip, no raw markup", () =>
      inFixture(`[Rust](${WIKI}) and ${WIKI} and [notes](notes_(v2).md) end`, (stage) => {
        const chips = Array.from(stage.querySelectorAll<HTMLAnchorElement>("a[data-external-link]"));
        if (chips.length !== 2) return `${chips.length} chips, expected 2`;
        const wrong = chips.find((chip) => chip.getAttribute("href") !== WIKI);
        if (wrong !== undefined) return `a chip opens ${wrong.getAttribute("href")}`;
        const text = stage.textContent ?? "";
        if (text.includes("](") || text.includes("programming_language)")) return `raw markup shows: ${text}`;
        return text.endsWith(" end") ? null : `the text after the links is lost: ${text}`;
      }),
    ),
  );

  return checks;
}
