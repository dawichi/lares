/**
 * Desktop zoom (docs/operations/sidebar-settings.md, "Desktop zoom"): the keyboard rule, the steps and the controller
 * that keeps the zoom the owner asked for apart from the zoom that was saved. Pure of the browser: the key reads a
 * plain event shape and the save is injected, so the rules are unit-tested without a DOM.
 *
 * The page cannot zoom itself (the window's capability has no webview permission and no command exists for it). The
 * app applies a brain's zoom in Rust when it saves the settings file (`settings_write`) and at start. So the zoom
 * the owner sees is the last one that was saved, and a save that fails leaves the window where it was.
 */
import { ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from "@lares/core";

export type ZoomAction = "in" | "out" | "reset";

/** What the rule reads of a DOM `KeyboardEvent`. */
export interface ZoomKey {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly isComposing: boolean;
  readonly defaultPrevented: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

/**
 * The zoom a key asks for: Command (macOS) or Ctrl (Linux, Windows) with `+` or `=` to zoom in, `-` to zoom out and `0`
 * to go back to 100%. The key is read by what it types, so a layout where `+` is a key of its own (Spanish) works the
 * same as one where it is Shift and `=`; Shift is allowed for that reason. The keypad's `+` and `-` count too, by
 * position as well, so they work whatever Num Lock does; its `0` only when it types `0` (with Num Lock off it is
 * Insert, and Ctrl+Insert is Copy).
 *
 * Alt is never allowed (AltGr is Ctrl+Alt on Windows and Linux, and types `[`, `]` and `\\` on Spanish layouts), and
 * neither is both Command and Ctrl at once. A key an input method is composing or something else used is not a zoom.
 */
export function zoomAction(event: ZoomKey): ZoomAction | null {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey) return null;
  if (event.metaKey === event.ctrlKey) return null;
  if (event.code === "NumpadAdd") return "in";
  if (event.code === "NumpadSubtract") return "out";
  switch (event.key) {
    case "+":
    case "=":
      return "in";
    case "-":
    case "_":
      return "out";
    case "0":
      return "reset";
    default:
      return null;
  }
}

/** The zoom after one action: always a step of the range, and never past its ends. */
export function stepZoom(percent: number, action: ZoomAction): number {
  if (action === "reset") return ZOOM_DEFAULT;
  const next = action === "in" ? percent + ZOOM_STEP : percent - ZOOM_STEP;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
}

/** What the controller tells the page. */
export type ZoomEvent =
  /** The zoom the owner asked for; `changed` is false at an end of the range or when nothing moved. */
  | { readonly kind: "asked"; readonly percent: number; readonly changed: boolean }
  /** A save failed: the zoom is back at `percent`, the last one that was saved. */
  | { readonly kind: "failed"; readonly percent: number; readonly message: string };

export type ZoomSave = (
  percent: number,
) => Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;

/**
 * The zoom a brain asks for and the zoom that is saved.
 *
 * - Every action starts from the zoom the owner last asked for, not from the saved one, so five quick presses are
 *   five steps even though the first save has not finished.
 * - One save runs at a time, and it always carries the latest ask: presses that arrive while a save is running
 *   are folded into the next save instead of queueing one save each, so the window catches up in at most one more write.
 * - A save that fails ends the run: the zoom returns to the last saved one, and the owner is told once. A later
 *   action starts again from there.
 */
export class ZoomController {
  private asked: number;
  private saved: number;
  private running = false;

  constructor(
    initial: number,
    private readonly save: ZoomSave,
    private readonly notify: (event: ZoomEvent) => void,
  ) {
    this.asked = initial;
    this.saved = initial;
  }

  /** The zoom the owner last asked for (what the page shows). */
  get percent(): number {
    return this.asked;
  }

  apply(action: ZoomAction): void {
    this.ask(stepZoom(this.asked, action));
  }

  /** An exact step of the range (Settings); anything else is ignored. */
  set(percent: number): void {
    if (
      !Number.isInteger(percent) ||
      percent < ZOOM_MIN ||
      percent > ZOOM_MAX ||
      (percent - ZOOM_MIN) % ZOOM_STEP !== 0
    )
      return;
    this.ask(percent);
  }

  private ask(percent: number): void {
    const changed = percent !== this.asked;
    this.asked = percent;
    this.notify({ kind: "asked", percent, changed });
    if (changed) void this.flush();
  }

  private async flush(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.asked !== this.saved) {
        const wanted = this.asked;
        const result = await this.save(wanted).catch((error: unknown) => ({
          ok: false as const,
          message: error instanceof Error ? error.message : String(error),
        }));
        if (!result.ok) {
          this.asked = this.saved;
          this.notify({ kind: "failed", percent: this.saved, message: result.message });
          return;
        }
        this.saved = wanted;
      }
    } finally {
      this.running = false;
    }
  }
}
