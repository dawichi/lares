import { describe, expect, test } from "bun:test";
import { stepZoom, ZoomController, type ZoomEvent, type ZoomKey, type ZoomSave, zoomAction } from "../src/lib/zoom.ts";

const key = (init: Partial<ZoomKey> & { readonly key: string }): ZoomKey => ({
  code: "",
  keyCode: 0,
  isComposing: false,
  defaultPrevented: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...init,
});
const withMeta = (init: Partial<ZoomKey> & { readonly key: string }) => key({ metaKey: true, ...init });
const withCtrl = (init: Partial<ZoomKey> & { readonly key: string }) => key({ ctrlKey: true, ...init });

describe("the zoom shortcuts", () => {
  test("Command or Ctrl with + or = zooms in, - zooms out and 0 resets", () => {
    for (const hold of [withMeta, withCtrl]) {
      expect(zoomAction(hold({ key: "+" }))).toBe("in");
      expect(zoomAction(hold({ key: "=" }))).toBe("in");
      expect(zoomAction(hold({ key: "-" }))).toBe("out");
      expect(zoomAction(hold({ key: "0" }))).toBe("reset");
    }
  });

  test("a US layout types + as Shift and =, and Shift is allowed", () => {
    expect(zoomAction(withMeta({ key: "+", code: "Equal" }))).toBe("in");
    expect(zoomAction(withMeta({ key: "=", code: "Equal" }))).toBe("in");
    expect(zoomAction(withMeta({ key: "_", code: "Minus" }))).toBe("out");
  });

  test("a Spanish layout has + and - as keys of their own, and 0 without Shift", () => {
    // ISO Spanish: + is BracketRight, - is Slash, 0 is Digit0, = is Shift+0.
    expect(zoomAction(withMeta({ key: "+", code: "BracketRight" }))).toBe("in");
    expect(zoomAction(withCtrl({ key: "+", code: "BracketRight" }))).toBe("in");
    expect(zoomAction(withMeta({ key: "-", code: "Slash" }))).toBe("out");
    expect(zoomAction(withCtrl({ key: "-", code: "Slash" }))).toBe("out");
    expect(zoomAction(withMeta({ key: "0", code: "Digit0" }))).toBe("reset");
    expect(zoomAction(withMeta({ key: "=", code: "Digit0" }))).toBe("in");
  });

  test("the keypad works, whatever Num Lock does to what it types", () => {
    expect(zoomAction(withCtrl({ key: "+", code: "NumpadAdd" }))).toBe("in");
    expect(zoomAction(withCtrl({ key: "-", code: "NumpadSubtract" }))).toBe("out");
    expect(zoomAction(withCtrl({ key: "0", code: "Numpad0" }))).toBe("reset");
    expect(zoomAction(withMeta({ key: "+", code: "NumpadAdd" }))).toBe("in");
    expect(zoomAction(withMeta({ key: "-", code: "NumpadSubtract" }))).toBe("out");
    // A layout that reports another character for the keypad's keys still gets the position.
    expect(zoomAction(withCtrl({ key: "Add", code: "NumpadAdd" }))).toBe("in");
    expect(zoomAction(withCtrl({ key: "Subtract", code: "NumpadSubtract" }))).toBe("out");
  });

  test("Ctrl+Insert (Num Lock off, keypad 0) is Copy, not a zoom", () => {
    expect(zoomAction(withCtrl({ key: "Insert", code: "Numpad0" }))).toBeNull();
    expect(zoomAction(withCtrl({ key: "Insert", code: "Insert" }))).toBeNull();
  });

  test("a key without Command or Ctrl is just typing", () => {
    for (const k of ["+", "=", "-", "0", "_"]) expect(zoomAction(key({ key: k }))).toBeNull();
    expect(zoomAction(key({ key: "+", code: "NumpadAdd" }))).toBeNull();
    expect(zoomAction(key({ key: "-", code: "NumpadSubtract" }))).toBeNull();
  });

  test("Command and Ctrl together are another shortcut", () => {
    expect(zoomAction(key({ key: "+", metaKey: true, ctrlKey: true }))).toBeNull();
  });

  test("Alt is never a zoom: AltGr is Ctrl+Alt on Windows and Linux, and types characters", () => {
    expect(zoomAction(key({ key: "+", ctrlKey: true, altKey: true }))).toBeNull();
    expect(zoomAction(key({ key: "-", ctrlKey: true, altKey: true }))).toBeNull();
    expect(zoomAction(key({ key: "0", metaKey: true, altKey: true }))).toBeNull();
    expect(zoomAction(key({ key: "+", code: "NumpadAdd", ctrlKey: true, altKey: true }))).toBeNull();
  });

  test("other keys with Command or Ctrl are not zooms", () => {
    for (const k of ["a", "k", "h", "1", "9", "*", "]", "[", "Enter", "ArrowUp", "Escape", "Insert", ""])
      expect(zoomAction(withMeta({ key: k }))).toBeNull();
  });

  test("a key an input method is composing, or something already used, is not a zoom", () => {
    expect(zoomAction(withMeta({ key: "+", isComposing: true }))).toBeNull();
    expect(zoomAction(withMeta({ key: "+", keyCode: 229 }))).toBeNull();
    expect(zoomAction(withMeta({ key: "+", defaultPrevented: true }))).toBeNull();
  });
});

describe("the steps", () => {
  test("a step of 10 each way, never past 50 or 200", () => {
    expect(stepZoom(100, "in")).toBe(110);
    expect(stepZoom(100, "out")).toBe(90);
    expect(stepZoom(190, "in")).toBe(200);
    expect(stepZoom(200, "in")).toBe(200);
    expect(stepZoom(60, "out")).toBe(50);
    expect(stepZoom(50, "out")).toBe(50);
  });

  test("reset goes to 100 from anywhere", () => {
    for (const from of [50, 70, 100, 130, 200]) expect(stepZoom(from, "reset")).toBe(100);
  });

  test("walking the whole range visits every step once each way", () => {
    const walk = (from: number, action: "in" | "out") => {
      const visited = [from];
      for (let next = stepZoom(from, action); next !== visited.at(-1); next = stepZoom(next, action))
        visited.push(next);
      return visited;
    };
    expect(walk(100, "in")).toEqual([100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200]);
    expect(walk(200, "out")).toEqual([200, 190, 180, 170, 160, 150, 140, 130, 120, 110, 100, 90, 80, 70, 60, 50]);
  });
});

type Settle = (result: { ok: true } | { ok: false; message: string }) => void;

/** A save the test settles by hand, to put a second action in while the first save is still running. */
function harness(initial = 100) {
  const saves: number[] = [];
  const pending: Settle[] = [];
  const events: ZoomEvent[] = [];
  const save: ZoomSave = (percent) => {
    saves.push(percent);
    return new Promise((resolve) => pending.push(resolve));
  };
  const zoom = new ZoomController(initial, save, (event) => events.push(event));
  /** Lets the controller's own promise steps run. */
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return { zoom, saves, pending, events, tick };
}

describe("the zoom controller", () => {
  test("an action asks for the next step and saves it", async () => {
    const h = harness();
    h.zoom.apply("in");
    expect(h.zoom.percent).toBe(110);
    expect(h.events).toEqual([{ kind: "asked", percent: 110, changed: true }]);
    expect(h.saves).toEqual([110]);
    h.pending[0]?.({ ok: true });
    await h.tick();
    expect(h.saves).toEqual([110]);
    expect(h.events).toHaveLength(1);
  });

  test("quick presses each take one step from the last ask, not from the saved zoom", async () => {
    const h = harness();
    for (let i = 0; i < 5; i++) h.zoom.apply("in");
    expect(h.zoom.percent).toBe(150);
    expect(h.events.map((e) => e.kind === "asked" && e.percent)).toEqual([110, 120, 130, 140, 150]);
    // One save is running, and it is the first one: the others wait for it instead of piling up.
    expect(h.saves).toEqual([110]);
    h.pending[0]?.({ ok: true });
    await h.tick();
    // The next save carries the latest ask, so 120 to 140 are never written.
    expect(h.saves).toEqual([110, 150]);
    h.pending[1]?.({ ok: true });
    await h.tick();
    expect(h.saves).toEqual([110, 150]);
    expect(h.zoom.percent).toBe(150);
  });

  test("a press while a save runs, then the opposite press, ends where it started", async () => {
    const h = harness();
    h.zoom.apply("in");
    h.zoom.apply("in");
    h.zoom.apply("out");
    expect(h.zoom.percent).toBe(110);
    h.pending[0]?.({ ok: true });
    await h.tick();
    // Asked 110, saved 110 already: nothing more to write.
    expect(h.saves).toEqual([110]);
  });

  test("a held key past the end stays at the end and writes nothing more", async () => {
    const h = harness(190);
    h.zoom.apply("in");
    h.pending[0]?.({ ok: true });
    await h.tick();
    for (let i = 0; i < 20; i++) h.zoom.apply("in");
    await h.tick();
    expect(h.zoom.percent).toBe(200);
    expect(h.saves).toEqual([200]);
    // Each press still tells the page, so the indicator shows again; only the first one moved.
    const asked = h.events.filter((e) => e.kind === "asked");
    expect(asked).toHaveLength(21);
    expect(asked.filter((e) => e.kind === "asked" && e.changed)).toHaveLength(1);
    expect(asked.at(-1)).toEqual({ kind: "asked", percent: 200, changed: false });
  });

  test("at the smallest zoom, zooming out again writes nothing", async () => {
    const h = harness(50);
    h.zoom.apply("out");
    await h.tick();
    expect(h.saves).toEqual([]);
    expect(h.events).toEqual([{ kind: "asked", percent: 50, changed: false }]);
  });

  test("reset at 100 writes nothing, and from another zoom saves 100", async () => {
    const h = harness();
    h.zoom.apply("reset");
    await h.tick();
    expect(h.saves).toEqual([]);
    h.zoom.apply("in");
    h.pending[0]?.({ ok: true });
    await h.tick();
    h.zoom.apply("reset");
    expect(h.zoom.percent).toBe(100);
    expect(h.saves).toEqual([110, 100]);
  });

  test("a failed save puts the zoom back at the last saved one, once", async () => {
    const h = harness();
    h.zoom.apply("in");
    h.pending[0]?.({ ok: true });
    await h.tick();
    h.zoom.apply("in");
    h.zoom.apply("in");
    expect(h.zoom.percent).toBe(130);
    h.pending[1]?.({ ok: false, message: "The settings file is full." });
    await h.tick();
    expect(h.zoom.percent).toBe(110);
    const failures = h.events.filter((e) => e.kind === "failed");
    expect(failures).toEqual([{ kind: "failed", percent: 110, message: "The settings file is full." }]);
    // The press that came in during the failed save is not saved behind the owner's back.
    expect(h.saves).toEqual([110, 120]);
  });

  test("after a failure the next action starts again from the saved zoom", async () => {
    const h = harness();
    h.zoom.apply("in");
    h.pending[0]?.({ ok: false, message: "no" });
    await h.tick();
    expect(h.zoom.percent).toBe(100);
    h.zoom.apply("in");
    expect(h.zoom.percent).toBe(110);
    expect(h.saves).toEqual([110, 110]);
    h.pending[1]?.({ ok: true });
    await h.tick();
    h.zoom.apply("in");
    expect(h.saves).toEqual([110, 110, 120]);
  });

  test("a save that throws is a failure too", async () => {
    const events: ZoomEvent[] = [];
    const zoom = new ZoomController(
      100,
      () => Promise.reject(new Error("The desktop app's IPC is missing.")),
      (event) => events.push(event),
    );
    zoom.apply("out");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(zoom.percent).toBe(100);
    expect(events.at(-1)).toEqual({ kind: "failed", percent: 100, message: "The desktop app's IPC is missing." });
  });

  test("a save that throws something that is not an Error reports its text", async () => {
    const events: ZoomEvent[] = [];
    const zoom = new ZoomController(
      100,
      () => Promise.reject("disk full"),
      (event) => events.push(event),
    );
    zoom.apply("in");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(events.at(-1)).toEqual({ kind: "failed", percent: 100, message: "disk full" });
  });

  test("set takes only a step of the range", async () => {
    const h = harness();
    for (const bad of [0, 40, 55, 125, 210, 100.5, Number.NaN, Number.POSITIVE_INFINITY, -100]) h.zoom.set(bad);
    expect(h.events).toEqual([]);
    expect(h.saves).toEqual([]);
    h.zoom.set(80);
    expect(h.zoom.percent).toBe(80);
    expect(h.saves).toEqual([80]);
  });

  test("a start at a stored zoom keeps it and steps from there", () => {
    const h = harness(130);
    expect(h.zoom.percent).toBe(130);
    h.zoom.apply("out");
    expect(h.zoom.percent).toBe(120);
    expect(h.saves).toEqual([120]);
  });
});
