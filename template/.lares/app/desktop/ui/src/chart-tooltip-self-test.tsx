/**
 * Self-test for the series swatches of a chart tooltip (lib/chart-tooltip.ts): the colour chips that tie a tooltip
 * row to the line it describes. It mounts the real production `Chart` (so the real Vega-Lite theme, the real worker
 * and the real stylesheet apply) with fictional rows into temporary fixtures in the live document, hovers the way a
 * pointer does, compares what the tooltip paints with what the SVG paints, and removes everything again. It reads
 * nothing from the vault and writes nothing. `checkSeriesTooltips(Chart)` is called by the built web and desktop
 * walkthrough (self-test.ts).
 *
 * The fixture is a layered line chart: one line per person coloured by a categorical `person` encoding, a dashed
 * median rule, and an invisible rule layer whose tooltip lists one row per person (named for the person, so the row
 * name is a value of the colour scale) followed by "Experience" and "Median" (not colour-scale values, so no swatch).
 * Each swatch is the element marked `[data-chart-swatch]` inside the row's `dt`.
 */
import type { ChartRow } from "@lares/core";
import { createRoot } from "react-dom/client";
import type ChartComponent from "./chart.tsx";

export interface SeriesTooltipCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

type ChartType = typeof ChartComponent;

const SWATCH = "[data-chart-swatch]";
const FIXTURE = "data-chart-swatch-fixture";
/** Sub-pixel rounding: a box this close to a limit is on it. */
const EPSILON = 1;
const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];

interface Person {
  readonly name: string;
  readonly start: number;
  readonly step: number;
  /** The tooltip value; by default the salary in thousands, such as "45k". */
  readonly label?: string;
}

const YEARS = [2021, 2022, 2023, 2024, 2025, 2026] as const;
const HOVER_YEAR = 2024;
const LAST_YEAR = 2026;
/** At the hovered year the values are 45k, 52k and 39k, and "Experience" is "6 years". */
const PEOPLE: readonly Person[] = [
  { name: "Mira", start: 33_000, step: 4_000 },
  { name: "Tobias", start: 40_000, step: 4_000 },
  { name: "Wren", start: 30_000, step: 3_000 },
];
/** 40 characters (the longest a tooltip label keeps) and 120 characters (the longest value). */
const LONG_NAME = "Quillfeather-Bramblewick Ashdown Fenmoor";
const LONG_VALUE = `${Array.from({ length: 12 }, (_, i) => `value${String.fromCharCode(97 + i)}xyz`).join(" ")}z`;
const LONG_PERSON: Person = { name: LONG_NAME, start: 36_000, step: 3_000, label: LONG_VALUE };

const salaryAt = (person: Person, year: number) => person.start + person.step * (year - YEARS[0]);
const labelAt = (person: Person, year: number) => person.label ?? `${salaryAt(person, year) / 1000}k`;
const experienceAt = (year: number) => `${year - 2018} years`;

function rowsFor(people: readonly Person[]): ChartRow[] {
  return people.flatMap((person) =>
    YEARS.map((year) => ({
      person: person.name,
      year,
      salary: salaryAt(person, year),
      label: labelAt(person, year),
      experience: experienceAt(year),
      median: "45k",
    })),
  );
}

const X = { field: "year", type: "quantitative", axis: { format: "d", tickMinStep: 1 } };
const text = (field: string, title: string) => ({ field, type: "nominal", title });

/** Layered lines coloured by person, a median rule, and an invisible rule layer that carries the tooltip rows. */
function layeredChart(people: readonly Person[]): Record<string, unknown> {
  return {
    height: 200,
    layer: [
      {
        mark: { type: "line" },
        encoding: {
          x: X,
          y: { field: "salary", type: "quantitative" },
          color: { field: "person", type: "nominal", legend: null },
        },
      },
      {
        mark: { type: "rule", strokeDash: [4, 4], color: "foreground" },
        encoding: { y: { datum: 45_000, type: "quantitative" } },
      },
      {
        transform: [{ pivot: "person", value: "label", groupby: ["year", "experience", "median"], op: "max" }],
        mark: { type: "rule", opacity: 0, strokeWidth: 12 },
        encoding: {
          x: X,
          tooltip: [
            ...people.map((p) => text(p.name, p.name)),
            text("experience", "Experience"),
            text("median", "Median"),
          ],
        },
      },
    ],
  };
}

/** The same row names on a chart with no categorical colour: one constant-colour mark per year. */
const UNCOLOURED_CHART = {
  height: 200,
  mark: { type: "point", size: 120 },
  encoding: {
    x: X,
    y: { field: "salary", type: "quantitative" },
    tooltip: [
      ...PEOPLE.map((p) => text(p.name.toLowerCase(), p.name)),
      text("experience", "Experience"),
      text("median", "Median"),
    ],
  },
};
const UNCOLOURED_ROWS: ChartRow[] = YEARS.map((year) => ({
  year,
  salary: salaryAt(PEOPLE[0] as Person, year),
  ...Object.fromEntries(PEOPLE.map((p) => [p.name.toLowerCase(), labelAt(p, year)])),
  experience: experienceAt(year),
  median: "45k",
}));

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(found: () => T | null | undefined | false, tries = 100): Promise<T | null> {
  for (let i = 0; i < tries; i++) {
    const value = found();
    if (value !== null && value !== undefined && value !== false) return value;
    await pause(50);
  }
  return null;
}

/** The chart tooltip a person can see: attached, shown, not faded out and not marked hidden. */
function visibleTooltip(): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>('[role="tooltip"][data-chart-tooltip]')) {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const shown =
      !el.hidden &&
      el.getAttribute("aria-hidden") !== "true" &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) > 0 &&
      box.width > 0 &&
      box.height > 0;
    if (shown) return el;
  }
  return null;
}

/** A pointer move at the centre of an SVG mark, as the browser dispatches it for a real pointer. */
function pointerAt(mark: Element) {
  const box = mark.getBoundingClientRect();
  mark.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
    }),
  );
}

/** Mounts the real production Chart in its own React root; `corner` decides where the fixture sits in the window. */
function mount(Chart: ChartType, chart: Record<string, unknown>, rows: readonly ChartRow[], corner: "top" | "bottom") {
  const host = document.createElement("div");
  host.setAttribute(FIXTURE, "");
  host.style.setProperty("position", "fixed");
  host.style.setProperty("width", "min(640px, calc(100vw - 16px))");
  if (corner === "top") {
    host.style.setProperty("left", "8px");
    host.style.setProperty("top", "8px");
  } else {
    host.style.setProperty("right", "8px");
    host.style.setProperty("bottom", "8px");
  }
  document.body.append(host);
  const reactRoot = createRoot(host);
  reactRoot.render(<Chart chart={chart} rows={rows} />);
  return {
    host,
    unmount: () => {
      reactRoot.unmount();
      host.remove();
    },
  };
}

type Item = { datum?: Record<string, unknown> };
const itemOf = (el: Element) => (el as unknown as { __data__?: Item }).__data__;

/** The invisible rule of one year in a layered fixture (the one whose row carries the first person's value). */
function hoverRule(host: HTMLElement, year: number, firstPerson: string): Element | null {
  for (const rule of host.querySelectorAll('svg [class~="mark-rule"] > *')) {
    const datum = itemOf(rule)?.datum;
    if (datum?.["year"] === year && datum[firstPerson] !== undefined) return rule;
  }
  return null;
}

/** The mark of one year in the uncoloured fixture. */
function hoverPoint(host: HTMLElement, year: number): Element | null {
  for (const mark of host.querySelectorAll('svg [class~="mark-symbol"] > *'))
    if (itemOf(mark)?.datum?.["year"] === year) return mark;
  return null;
}

const isTransparent = (colour: string) =>
  colour === "transparent" || /,\s*0\)$/.test(colour) || /\/\s*0(\.0+)?%?\)$/.test(colour);

/** A colour as the browser computes it, so "#7aa6d6" and "rgb(122, 166, 214)" compare equal. */
function normalize(colour: string): string {
  const probe = document.createElement("span");
  probe.style.color = colour;
  // An unparsable colour must not fall back to the inherited one and match by accident.
  if (probe.style.color === "") return `unparsable ${JSON.stringify(colour)}`;
  document.body.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed;
}

/** What a swatch paints: its background, else its border, else the fill of an SVG shape inside it. */
function paintOf(swatch: Element): string | null {
  const style = getComputedStyle(swatch);
  if (!isTransparent(style.backgroundColor)) return normalize(style.backgroundColor);
  if (Number.parseFloat(style.borderTopWidth) > 0 && !isTransparent(style.borderTopColor))
    return normalize(style.borderTopColor);
  const shape =
    swatch instanceof SVGElement ? swatch : swatch.querySelector("svg rect, svg circle, svg path, svg line");
  if (shape === null) return null;
  const shapeStyle = getComputedStyle(shape);
  if (shapeStyle.fill !== "none" && !isTransparent(shapeStyle.fill)) return normalize(shapeStyle.fill);
  return shapeStyle.stroke !== "none" ? normalize(shapeStyle.stroke) : null;
}

/** The stroke of each person's drawn line, by person. */
function lineStrokes(host: HTMLElement): Map<string, string> {
  const strokes = new Map<string, string>();
  for (const path of host.querySelectorAll('svg [class~="mark-line"] path')) {
    const person = itemOf(path)?.datum?.["person"];
    if (typeof person === "string") strokes.set(person, normalize(getComputedStyle(path).stroke));
  }
  return strokes;
}

interface Row {
  readonly name: string;
  readonly value: string;
  readonly dt: HTMLElement;
  readonly dd: HTMLElement;
  readonly swatches: HTMLElement[];
}

/** The tooltip's rows: every `dt` with the `dd` that follows it. */
function rowsOf(tip: HTMLElement): Row[] {
  const rows: Row[] = [];
  let dt: HTMLElement | null = null;
  for (const cell of tip.querySelectorAll<HTMLElement>("dt, dd")) {
    if (cell.tagName === "DT") dt = cell;
    else if (dt !== null) {
      rows.push({
        name: dt.textContent?.trim() ?? "",
        value: cell.textContent?.trim() ?? "",
        dt,
        dd: cell,
        swatches: [...dt.querySelectorAll<HTMLElement>(SWATCH)],
      });
      dt = null;
    }
  }
  return rows;
}

/** The laid-out boxes of an element's own text (never of an element such as a swatch inside it). */
function textBoxes(el: Element): DOMRect[] {
  const boxes: DOMRect[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if ((node.textContent ?? "").trim() === "") continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) if (box.width > 0 && box.height > 0) boxes.push(box);
  }
  return boxes;
}

/** How many lines the text of an element occupies (0 when it has no laid-out text). */
function lineCount(el: Element): number {
  const tops = textBoxes(el)
    .map((box) => box.top)
    .sort((a, b) => a - b);
  let lines = 0;
  let last = Number.NEGATIVE_INFINITY;
  for (const top of tops) {
    if (top - last > 2) lines++;
    last = top;
  }
  return lines;
}

const leftOf = (el: Element) => Math.min(...textBoxes(el).map((box) => box.left));
const rightOf = (el: Element) => Math.max(...textBoxes(el).map((box) => box.right));
/** The distance between the furthest apart values; infinite when a row had no laid-out text, so it never passes. */
const spread = (values: readonly number[]) =>
  values.length === 0 || values.some((v) => !Number.isFinite(v))
    ? Number.POSITIVE_INFINITY
    : Math.max(...values) - Math.min(...values);
const quote = (value: unknown) => JSON.stringify(value);

/** Why a tooltip is not wholly inside the window or cuts its own content off; null when it fits. */
function misfit(tip: HTMLElement): string | null {
  const box = tip.getBoundingClientRect();
  const problems: string[] = [];
  if (box.left < -EPSILON) problems.push(`left edge ${box.left.toFixed(1)}px`);
  if (box.top < -EPSILON) problems.push(`top edge ${box.top.toFixed(1)}px`);
  if (box.right > window.innerWidth + EPSILON)
    problems.push(`right edge ${box.right.toFixed(1)}px beyond a ${window.innerWidth}px window`);
  if (box.bottom > window.innerHeight + EPSILON)
    problems.push(`bottom edge ${box.bottom.toFixed(1)}px beyond a ${window.innerHeight}px window`);
  if (tip.scrollWidth > tip.clientWidth + EPSILON)
    problems.push(`content ${tip.scrollWidth}px wide in ${tip.clientWidth}px`);
  if (tip.scrollHeight > tip.clientHeight + EPSILON)
    problems.push(`content ${tip.scrollHeight}px tall in ${tip.clientHeight}px`);
  return problems.length === 0 ? null : problems.join("; ");
}

/**
 * Hovers one year of a mounted fixture and returns the visible tooltip, or why there is none (a chart that could not
 * be drawn shows its own alert, which is the most useful reason).
 */
async function hover(
  host: HTMLElement,
  find: () => Element | null,
): Promise<{ tip: HTMLElement; error: null } | { tip: null; error: string }> {
  const mark = await waitFor(find);
  if (mark === null)
    return { tip: null, error: host.querySelector('[role="alert"]')?.textContent ?? "no hover target was drawn" };
  pointerAt(mark);
  const tip = await waitFor(visibleTooltip);
  return tip === null
    ? { tip: null, error: "no visible [role=tooltip][data-chart-tooltip] after pointermove on the mark" }
    : { tip, error: null };
}

/**
 * Checks of the series swatches (the real Chart under the real stylesheet), in light and in dark, plus a chart
 * without categorical colour. Mounts its own fixtures, restores the theme and removes everything it created.
 */
export async function checkSeriesTooltips(Chart: ChartType): Promise<SeriesTooltipCheck[]> {
  const checks: SeriesTooltipCheck[] = [];
  const add = (name: string, problem: string | null, detail: string) =>
    checks.push({ name, ok: problem === null, detail: problem ?? detail });
  const html = document.documentElement;
  const themeBefore = html.dataset["theme"];
  const tooltipsBefore = document.querySelectorAll("[data-chart-tooltip]").length;
  const swatchColours = new Map<Theme, Map<string, string>>();
  const names = PEOPLE.map((p) => p.name);
  const expected = [
    ...PEOPLE.map((p) => ({ name: p.name, value: labelAt(p, HOVER_YEAR) })),
    { name: "Experience", value: experienceAt(HOVER_YEAR) },
    { name: "Median", value: "45k" },
  ];

  const layeredScenario = async (theme: Theme) => {
    const label = (what: string) => `chart swatches (${theme}): ${what}`;
    const failAll = (reason: string, whats: readonly string[]) => {
      for (const what of whats) add(label(what), reason, "");
    };
    const view = mount(Chart, layeredChart(PEOPLE), rowsFor(PEOPLE), "top");
    try {
      const shown = await hover(view.host, () => hoverRule(view.host, HOVER_YEAR, names[0] ?? ""));
      const whats = [
        "the tooltip lists a row for each person, Experience and Median",
        "only the person rows have a swatch",
        "each swatch is the colour of its person's drawn line",
        "swatches are hidden from assistive technology and hold no text",
        "each swatch sits before its label, centred on its first line",
        "labels align left and values align right in every row",
        "labels and values stay on one line",
      ];
      if (shown.tip === null) return failAll(shown.error, whats);
      const tip = shown.tip;
      const rows = rowsOf(tip);
      const row = (name: string) => rows.find((r) => r.name === name);
      const personRows = names.map((name) => row(name));

      const wrongRow = expected.find((want, i) => rows[i]?.name !== want.name || rows[i]?.value !== want.value);
      add(
        label(whats[0] as string),
        rows.length !== expected.length || wrongRow !== undefined
          ? `rows ${quote(rows.map((r) => [r.name, r.value]))}, expected ${quote(expected.map((e) => [e.name, e.value]))}`
          : null,
        quote(rows.map((r) => `${r.name}: ${r.value}`)),
      );

      const swatchCounts = rows.map((r) => `${r.name}=${r.swatches.length}`);
      const stray = rows.filter((r) => (names.includes(r.name) ? r.swatches.length !== 1 : r.swatches.length !== 0));
      const total = tip.querySelectorAll(SWATCH).length;
      add(
        label(whats[1] as string),
        stray.length > 0
          ? `swatches per row: ${swatchCounts.join(", ")}`
          : total !== names.length
            ? `${total} swatches in the tooltip, ${names.length} inside a label (the rest are outside any dt)`
            : null,
        `one swatch each for ${names.join(", ")}; none for Experience and Median`,
      );

      const strokes = lineStrokes(view.host);
      const colours = new Map<string, string>();
      const mismatches: string[] = [];
      for (const [i, person] of names.entries()) {
        const swatch = personRows[i]?.swatches[0];
        const paint = swatch === undefined ? null : paintOf(swatch);
        const stroke = strokes.get(person);
        if (paint === null) mismatches.push(`${person}: the swatch paints no colour`);
        else if (stroke === undefined) mismatches.push(`${person}: no line was drawn for the person`);
        else if (paint !== stroke) mismatches.push(`${person}: swatch ${paint}, line ${stroke}`);
        if (paint !== null) colours.set(person, paint);
      }
      swatchColours.set(theme, colours);
      const distinct = new Set(strokes.values()).size === names.length;
      add(
        label(whats[2] as string),
        mismatches.length > 0
          ? mismatches.join("; ")
          : !distinct
            ? `the lines share colours: ${quote([...strokes])}`
            : null,
        [...colours].map(([person, colour]) => `${person} ${colour}`).join(", "),
      );

      const hidden = rows
        .flatMap((r) => r.swatches.map((s) => ({ row: r.name, swatch: s })))
        .filter(
          ({ swatch }) =>
            swatch.getAttribute("aria-hidden") !== "true" ||
            (swatch.textContent ?? "") !== "" ||
            swatch.querySelector("title, desc") !== null,
        );
      add(
        label(whats[3] as string),
        hidden.length > 0
          ? `not aria-hidden="true" or holding text: ${hidden.map((h) => h.row).join(", ")}`
          : rows.some((r) => names.includes(r.name) && r.swatches.length === 0)
            ? "a person row has no swatch to check"
            : null,
        `aria-hidden="true", no text, and each label reads only ${quote(names)}`,
      );

      const placement = personRows.flatMap((r, i) => {
        const swatch = r?.swatches[0];
        if (r === undefined || swatch === undefined) return [`${names[i]}: no swatch`];
        const box = swatch.getBoundingClientRect();
        const line = textBoxes(r.dt).sort((a, b) => a.top - b.top)[0];
        if (line === undefined) return [`${r.name}: the label has no laid-out text`];
        const problems: string[] = [];
        if (box.width <= 0 || box.height <= 0) problems.push("the swatch has no size");
        if (box.right > line.left + EPSILON)
          problems.push(
            `the swatch ends at ${box.right.toFixed(1)}, after the label starts at ${line.left.toFixed(1)}`,
          );
        const offset = Math.abs(box.top + box.height / 2 - (line.top + line.height / 2));
        if (offset > 2.5) problems.push(`the swatch centre is ${offset.toFixed(1)}px off the first line's centre`);
        const tipBox = tip.getBoundingClientRect();
        if (box.left < tipBox.left - EPSILON || box.right > tipBox.right + EPSILON)
          problems.push("the swatch leaves the tooltip");
        return problems.map((p) => `${r.name}: ${p}`);
      });
      add(
        label(whats[4] as string),
        placement.length > 0 ? placement.join("; ") : null,
        "before the label, vertically centred",
      );

      const labelLeft = rows.map((r) => leftOf(r.dt));
      const valueRight = rows.map((r) => rightOf(r.dd));
      const alignProblems: string[] = [];
      if (spread(labelLeft) > EPSILON)
        alignProblems.push(`labels start at ${quote(labelLeft.map((n) => Math.round(n * 10) / 10))}, not at one x`);
      if (spread(valueRight) > EPSILON)
        alignProblems.push(`values end at ${quote(valueRight.map((n) => Math.round(n * 10) / 10))}, not at one x`);
      const dtAlign = new Set(rows.map((r) => getComputedStyle(r.dt).textAlign));
      const ddAlign = new Set(rows.map((r) => getComputedStyle(r.dd).textAlign));
      if ([...dtAlign].some((a) => a !== "left" && a !== "start"))
        alignProblems.push(`label text-align ${quote([...dtAlign])}`);
      if ([...ddAlign].some((a) => a !== "right" && a !== "end"))
        alignProblems.push(`value text-align ${quote([...ddAlign])}`);
      add(
        label(whats[5] as string),
        alignProblems.length > 0 ? alignProblems.join("; ") : null,
        "one left edge for labels, one right edge for values",
      );

      const wrapped = rows.flatMap((r) => [
        ...(lineCount(r.dt) === 1 ? [] : [`${r.name} label on ${lineCount(r.dt)} lines`]),
        ...(lineCount(r.dd) === 1 ? [] : [`${r.name} value ${quote(r.value)} on ${lineCount(r.dd)} lines`]),
      ]);
      add(
        label(whats[6] as string),
        row("Experience") === undefined || row("Median") === undefined
          ? "no Experience or Median row to measure"
          : wrapped.length > 0
            ? wrapped.join("; ")
            : null,
        "every label and value, Experience and the 45k values included, is on one line",
      );
    } finally {
      view.unmount();
    }
  };

  const longScenario = async (theme: Theme) => {
    const label = (what: string) => `chart swatches (${theme}): ${what}`;
    const whats = [
      "a 40-character label and a 120-character value keep their text",
      "a 40-character label and a 120-character value fit the viewport",
      "a 40-character label keeps its swatch, in its line's colour",
    ];
    const fixtureLengths = `${LONG_NAME.length}-character label, ${LONG_VALUE.length}-character value`;
    if (LONG_NAME.length !== 40 || LONG_VALUE.length !== 120) {
      for (const what of whats) add(label(what), `fixture error: ${fixtureLengths}`, "");
      return;
    }
    // In the bottom-right corner, at the last year: the tooltip has to flip left and up to stay in the window.
    const view = mount(Chart, layeredChart([LONG_PERSON]), rowsFor([LONG_PERSON]), "bottom");
    try {
      const shown = await hover(view.host, () => hoverRule(view.host, LAST_YEAR, LONG_NAME));
      if (shown.tip === null) {
        for (const what of whats) add(label(what), shown.error, "");
        return;
      }
      const tip = shown.tip;
      const rows = rowsOf(tip);
      const first = rows[0];
      add(
        label(whats[0] as string),
        first === undefined
          ? "the tooltip has no row"
          : first.name !== LONG_NAME
            ? `label ${quote(first.name)}`
            : first.value !== LONG_VALUE
              ? `value ${quote(first.value)}`
              : null,
        "the label and the value are shown whole",
      );
      add(
        label(whats[1] as string),
        misfit(tip),
        `inside the ${window.innerWidth}x${window.innerHeight} window, nothing cut off`,
      );
      const swatch = first?.swatches[0];
      const paint = swatch === undefined ? null : paintOf(swatch);
      const stroke = lineStrokes(view.host).get(LONG_NAME);
      const line = first === undefined ? undefined : textBoxes(first.dt).sort((a, b) => a.top - b.top)[0];
      const box = swatch?.getBoundingClientRect();
      const tipBox = tip.getBoundingClientRect();
      add(
        label(whats[2] as string),
        first === undefined || swatch === undefined || box === undefined
          ? "the long label has no swatch"
          : first.swatches.length !== 1
            ? `${first.swatches.length} swatches on the row`
            : box.width <= 0 || box.height <= 0
              ? "the swatch has no size"
              : box.left < tipBox.left - EPSILON || box.right > tipBox.right + EPSILON
                ? "the swatch leaves the tooltip"
                : line !== undefined && box.right > line.left + EPSILON
                  ? "the swatch overlaps the label's first line"
                  : stroke === undefined
                    ? "no line was drawn for the person"
                    : paint !== stroke
                      ? `swatch ${paint}, line ${stroke}`
                      : null,
        `swatch ${paint} equals the line`,
      );
    } finally {
      view.unmount();
    }
  };

  try {
    for (const theme of THEMES) {
      html.dataset["theme"] = theme;
      await layeredScenario(theme);
      await longScenario(theme);
    }
    const [light, dark] = [swatchColours.get("light"), swatchColours.get("dark")];
    const same = names.filter((name) => light?.get(name) === undefined || light.get(name) === dark?.get(name));
    add(
      "chart swatches follow the theme: every person's colour differs between light and dark",
      light === undefined || dark === undefined || light.size === 0 || dark.size === 0
        ? "no swatch colours were read in one of the themes"
        : same.length > 0
          ? `the same colour in both themes for ${same.join(", ")}`
          : null,
      names.map((name) => `${name} ${light?.get(name)} -> ${dark?.get(name)}`).join("; "),
    );

    // A chart with no categorical colour has no series to point at, even when a row is named like a person.
    html.dataset["theme"] = "light";
    const view = mount(Chart, UNCOLOURED_CHART, UNCOLOURED_ROWS, "top");
    try {
      const shown = await hover(view.host, () => hoverPoint(view.host, HOVER_YEAR));
      const rows = shown.tip === null ? [] : rowsOf(shown.tip);
      const swatches = document.querySelectorAll(SWATCH).length;
      add(
        "a chart without categorical colour shows no swatch, even for rows named like people",
        shown.tip === null
          ? shown.error
          : rows.map((r) => r.name).join("|") !== [...names, "Experience", "Median"].join("|")
            ? `rows ${quote(rows.map((r) => r.name))}, expected ${quote([...names, "Experience", "Median"])}`
            : swatches > 0
              ? `${swatches} [data-chart-swatch] in the document`
              : null,
        `${rows.length} rows (${rows.map((r) => r.name).join(", ")}), no [data-chart-swatch]`,
      );
    } finally {
      view.unmount();
    }
  } catch (error) {
    add("chart swatch checks ran to the end", error instanceof Error ? error.message : String(error), "");
  } finally {
    if (themeBefore === undefined) delete html.dataset["theme"];
    else html.dataset["theme"] = themeBefore;
  }

  const clean = await waitFor(
    () =>
      document.querySelector(`[${FIXTURE}]`) === null &&
      document.querySelector(SWATCH) === null &&
      document.querySelectorAll("[data-chart-tooltip]").length === tooltipsBefore,
  );
  add(
    "chart swatch checks leave no fixture or tooltip behind and restore the theme",
    html.dataset["theme"] !== themeBefore
      ? `theme is ${quote(html.dataset["theme"])}, was ${quote(themeBefore)}`
      : clean === null
        ? "a fixture, a swatch or a tooltip is still in the document"
        : null,
    "fixtures removed, tooltip released, theme restored",
  );
  return checks;
}
