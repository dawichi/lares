import { describe, expect, test } from "bun:test";
import { type Inline, inlineText, MAX_INLINE_DEPTH, MAX_MARKS, parseInline } from "../src/lib/markdown-inline.ts";

const t = (text: string): Inline => ({ kind: "text", text });
const code = (text: string): Inline => ({ kind: "code", text });
const mark = (kind: "strong" | "em" | "del", ...children: Inline[]): Inline => ({ kind, children });
const link = (text: string, target: string, ...children: Inline[]): Inline => ({
  kind: "link",
  text,
  target,
  children: children.length > 0 ? children : [t(text)],
});

describe("nested marks", () => {
  test("a link inside bold is a link, and the text around it stays", () => {
    expect(parseInline("**Reference diagram: [Main picture](https://example.com/diagram)** (shared)")).toEqual([
      mark("strong", t("Reference diagram: "), link("Main picture", "https://example.com/diagram")),
      t(" (shared)"),
    ]);
  });

  test("a link, code and a URL inside emphasis", () => {
    expect(parseInline("*see [the note](a.md) and `lares doctor`*")).toEqual([
      mark("em", t("see "), link("the note", "a.md"), t(" and "), code("lares doctor")),
    ]);
    expect(parseInline("_https://example.com/x_")).toEqual([mark("em", { kind: "url", url: "https://example.com/x" })]);
  });

  test("marks of different kinds nest, and ***both*** is emphasis around bold", () => {
    expect(parseInline("**a *b* c**")).toEqual([mark("strong", t("a "), mark("em", t("b")), t(" c"))]);
    expect(parseInline("***both***")).toEqual([mark("em", mark("strong", t("both")))]);
    expect(parseInline("~~**a** and *b*~~")).toEqual([
      mark("del", mark("strong", t("a")), t(" and "), mark("em", t("b"))),
    ]);
  });

  test("a link's words hold marks, but no link or URL inside a link", () => {
    expect(parseInline("[**bold** and `code`](a.md)")).toEqual([
      link("**bold** and `code`", "a.md", mark("strong", t("bold")), t(" and "), code("code")),
    ]);
    // The words of a link that contain an address stay text: an anchor never holds an anchor.
    expect(parseInline("[see https://example.com/x](a.md)")).toEqual([
      link("see https://example.com/x", "a.md", t("see https://example.com/x")),
    ]);
  });

  test("a mark that is not closed stays as typed", () => {
    expect(parseInline("**open and *half")).toEqual([t("**open and *half")]);
    expect(parseInline("a * b * c and 2 * 3")).toEqual([t("a * b * c and 2 * 3")]);
  });

  test("an underscore needs a word boundary: names stay whole", () => {
    expect(parseInline("invoice_2026_q1.pdf and snake_case_name")).toEqual([
      t("invoice_2026_q1.pdf and snake_case_name"),
    ]);
    expect(parseInline("__init__ and _em_")).toEqual([t("__init__ and "), mark("em", t("em"))]);
  });
});

describe("strike", () => {
  test("exactly two tildes on each side, with no space just inside", () => {
    expect(parseInline("~~cancelled~~ and ~~two words~~")).toEqual([
      mark("del", t("cancelled")),
      t(" and "),
      mark("del", t("two words")),
    ]);
  });

  test("a single tilde, three or more, and a space inside the ends are text", () => {
    for (const text of [
      "about ~30 and ~40 items",
      "~one~",
      "~~~three~~~",
      "~~a~~~",
      "~~ spaced ~~",
      "~~spaced ~~",
      "~~ spaced~~",
    ]) {
      expect(parseInline(text)).toEqual([t(text)]);
    }
  });

  test("an unclosed ~~ is text, and a later strike still works", () => {
    expect(parseInline("~~open and then ~~closed~~")).toEqual([t("~~open and then "), mark("del", t("closed"))]);
    expect(parseInline("~~never closed")).toEqual([t("~~never closed")]);
  });

  test("code and URLs are protected: a ~~ inside one is text", () => {
    expect(parseInline("~~see `a~~b`~~")).toEqual([mark("del", t("see "), code("a~~b"))]);
    expect(parseInline("see https://example.com/~~a~~b today")).toEqual([
      t("see "),
      { kind: "url", url: "https://example.com/~~a~~b" },
      t(" today"),
    ]);
    expect(parseInline("~~<https://example.com/~~x>~~")).toEqual([
      mark("del", { kind: "url", url: "https://example.com/~~x" }),
    ]);
    expect(parseInline("~~[l](a~~b.md)~~")).toEqual([mark("del", link("l", "a~~b.md"))]);
  });

  test("a bare URL keeps literal trailing delimiters unless a matching mark is open", () => {
    for (const suffix of ["~", "~~", "~~archive~~", "_", "*"]) {
      const url = `https://example.com/a${suffix}`;
      expect(parseInline(url)).toEqual([{ kind: "url", url }]);
      expect(parseInline(`~~done~~ ${url}`)).toEqual([mark("del", t("done")), t(" "), { kind: "url", url }]);
    }
  });

  test("a closing mark glued to a URL is not part of it", () => {
    expect(parseInline("~~https://example.com/x~~.")).toEqual([
      mark("del", { kind: "url", url: "https://example.com/x" }),
      t("."),
    ]);
    expect(parseInline("**https://example.com/x**")).toEqual([
      mark("strong", { kind: "url", url: "https://example.com/x" }),
    ]);
  });
});

describe("bounds", () => {
  test("marks nest at most MAX_INLINE_DEPTH deep; the next one stays as typed", () => {
    // Strong, emphasis, strike and strong again are four levels; the emphasis inside them is a fifth.
    const out = parseInline("**a *b ~~c **d *e* d** c~~ b* a**");
    let depth = 0;
    let node: Inline | undefined = out[0];
    let innermost = "";
    while (node !== undefined && "children" in node) {
      depth++;
      innermost = inlineText(node.children);
      node = node.children.find((c) => "children" in c);
    }
    expect(depth).toBe(MAX_INLINE_DEPTH);
    expect(innermost).toBe("d *e* d");
  });

  test("a text with more delimiters than MAX_MARKS keeps them as typed, links and code still work", () => {
    const noisy = `${"*a ".repeat(MAX_MARKS + 1)}[l](a.md) \`c\``;
    const out = parseInline(noisy);
    expect(out.some((n) => n.kind === "strong" || n.kind === "em")).toBe(false);
    expect(out.some((n) => n.kind === "link")).toBe(true);
    expect(out.some((n) => n.kind === "code")).toBe(true);
  });

  test("with links off, a link is its words and a URL its text", () => {
    expect(parseInline("**[a](x.md)** https://example.com/y", { links: false })).toEqual([
      mark("strong", t("a")),
      t(" https://example.com/y"),
    ]);
  });

  test("pathological input returns", () => {
    for (const text of [
      "*".repeat(5000),
      "~".repeat(5001),
      "_*~".repeat(2000),
      "**a ".repeat(3000),
      "[".repeat(3000),
      "[a](b)".repeat(1000),
    ])
      expect(parseInline(text).length).toBeGreaterThan(0);
  });
});

describe("visible text", () => {
  test("is what the reader sees", () => {
    expect(inlineText(parseInline("**bold** `code` ~~gone~~ [a link](x.md) and snake_case"))).toBe(
      "bold code gone a link and snake_case",
    );
    expect(inlineText(parseInline("[Ticket](https://github.com/example-org/example-repo/issues/12)"))).toBe(
      "Ticket example-org/example-repo#12",
    );
    expect(inlineText(parseInline("about ~30"))).toBe("about ~30");
  });
});
