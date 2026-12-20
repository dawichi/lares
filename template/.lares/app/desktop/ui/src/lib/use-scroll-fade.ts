/**
 * Scroll fades as React hooks (lib/scroll-fade.ts has the logic; styles.css draws the fade).
 * `useScrollFade` returns a ref for any scrolling element; it composes with a ref the caller already has.
 * `usePageScrollFade` does the same for the page itself and is mounted once (by PageOutline).
 */
import { type Ref, type RefCallback, useCallback, useEffect } from "react";
import { attachPageScrollFade, attachScrollFade, type FadeAxis } from "./scroll-fade.ts";

function assign<T>(ref: Ref<T> | undefined, node: T | null): void {
  if (typeof ref === "function") ref(node);
  else if (ref !== undefined && ref !== null) ref.current = node;
}

export function useScrollFade<T extends HTMLElement>(axis: FadeAxis = "y", forwarded?: Ref<T>): RefCallback<T> {
  return useCallback(
    (node: T | null) => {
      if (node === null) return undefined;
      assign(forwarded, node);
      const detach = attachScrollFade(node, axis);
      return () => {
        detach();
        assign(forwarded, null);
      };
    },
    [axis, forwarded],
  );
}

export function usePageScrollFade(): void {
  useEffect(() => attachPageScrollFade(), []);
}
