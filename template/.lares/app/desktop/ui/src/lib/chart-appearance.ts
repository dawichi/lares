/**
 * When a chart's colours have to be read again. The theme makes the chart's colours from the page's design tokens
 * when it is drawn, and Vega only repaints what it has, so a change of theme needs a new drawing. Two things change
 * the tokens: Settings sets `data-theme` on the page's root element (Light and Dark), and with the System theme
 * there is no attribute at all: the stylesheet follows the operating system's `prefers-color-scheme`. The chart used
 * to be drawn again only when Settings changed, so with System it kept the old colours when the OS switched.
 * Browser objects are passed in, so the rules are unit-tested (test/chart-appearance.test.ts).
 */

export interface AppearanceDeps {
  readonly root: Element;
  readonly matchMedia: (query: string) => Pick<MediaQueryList, "addEventListener" | "removeEventListener">;
  readonly MutationObserver: new (callback: () => void) => Pick<MutationObserver, "observe" | "disconnect">;
}

/** The attribute Settings sets on the root element, and the query the stylesheet's System theme follows. */
export const THEME_ATTRIBUTE = "data-theme";
export const DARK_QUERY = "(prefers-color-scheme: dark)";

/**
 * Calls `onChange` after every change of the page's theme, from Settings or from the operating system. Returns the
 * function that stops watching. A browser without `matchMedia` is watched for Settings changes only.
 */
export function watchAppearance(deps: AppearanceDeps, onChange: () => void): () => void {
  const observer = new deps.MutationObserver(onChange);
  observer.observe(deps.root, { attributes: true, attributeFilter: [THEME_ATTRIBUTE] });
  const media = typeof deps.matchMedia === "function" ? deps.matchMedia(DARK_QUERY) : null;
  media?.addEventListener("change", onChange);
  return () => {
    observer.disconnect();
    media?.removeEventListener("change", onChange);
  };
}
