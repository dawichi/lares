import { describe, expect, test } from "bun:test";
import { type PageFocusEnv, pageFocus } from "../src/lib/page-focus.ts";

/** A shell with an address and a page on screen; the handoff's DOM side only counts the focus moves. */
function shell(address: string, shown: string | null = address) {
  const state = { address, shown, focused: 0 };
  const env: PageFocusEnv = {
    shownRoute: () => state.shown,
    wantedRoute: () => state.address,
    focus: () => {
      state.focused += 1;
    },
  };
  return { state, handoff: pageFocus(env) };
}

describe("page-focus handoff", () => {
  // The CI failure: the search closed on a navigation and the new page was committed, but the window painted no
  // frames, so a handoff queued on an animation frame never ran and the focus stayed on the body. Nothing here
  // schedules a frame or a timer: the handoff runs from the calls alone.
  test("runs at once when the page the address names is already shown, with no frame or timer", () => {
    const { state, handoff } = shell("#/areas/car/costs");
    handoff.request();
    expect(state.focused).toBe(1);
    expect(handoff.pending()).toBe(false);
  });

  test("waits while the old page is still shown, and runs when the shell commits the new one", () => {
    const { state, handoff } = shell("#/areas/car/costs", "#/daily");
    handoff.request();
    expect(state.focused).toBe(0);
    expect(handoff.pending()).toBe(true);
    state.shown = "#/areas/car/costs";
    handoff.shown();
    expect(state.focused).toBe(1);
    expect(handoff.pending()).toBe(false);
  });

  test("a page committed on the way that isn't the one the address names keeps it waiting", () => {
    const { state, handoff } = shell("#/areas/car/costs", "#/daily");
    handoff.request();
    state.shown = "#/agenda";
    handoff.shown();
    expect(state.focused).toBe(0);
    state.shown = "#/areas/car/costs";
    handoff.shown();
    expect(state.focused).toBe(1);
  });

  test("no page shown (the brain hidden) keeps it waiting until one is", () => {
    const { state, handoff } = shell("#/daily", null);
    handoff.request();
    expect(state.focused).toBe(0);
    state.shown = "#/daily";
    handoff.shown();
    expect(state.focused).toBe(1);
  });

  // The search opened again right after the choice: it cancels the handoff, which must not run when the page lands.
  test("a cancelled handoff never runs, also when its page is committed afterwards", () => {
    const { state, handoff } = shell("#/areas/car/costs", "#/daily");
    handoff.request();
    handoff.cancel();
    state.shown = "#/areas/car/costs";
    handoff.shown();
    expect(state.focused).toBe(0);
    expect(handoff.pending()).toBe(false);
  });

  test("a committed page with nothing waiting moves no focus, and a handoff runs once only", () => {
    const { state, handoff } = shell("#/daily");
    handoff.shown();
    expect(state.focused).toBe(0);
    handoff.request();
    handoff.shown();
    handoff.shown();
    expect(state.focused).toBe(1);
  });
});
