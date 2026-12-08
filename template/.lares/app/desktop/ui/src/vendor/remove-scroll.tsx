/**
 * A CSP-safe stand-in for `react-remove-scroll`, which Radix Dialog and DropdownMenu use to lock the page scroll
 * while they are open (vite.config.ts aliases the package to this file).
 *
 * The original injects a <style> element (through react-style-singleton) to hide the scroll bar. Under the
 * dashboard's strict CSP (`style-src 'self'`, no 'unsafe-inline') the browser refuses that element and reports a
 * violation. This version keeps the same API surface Radix uses (`as`, `shards`, `allowPinchZoom`, `enabled`,
 * children) and locks scrolling through the CSSOM instead (`element.style`), which the CSP allows.
 * Nested locks are counted; the page's own values come back when the last one closes.
 */
import { forwardRef, type ReactNode, type RefObject, useEffect } from "react";

type AnyComponent = React.ElementType;

interface Props {
  readonly as?: AnyComponent;
  readonly children?: ReactNode;
  readonly enabled?: boolean;
  readonly allowPinchZoom?: boolean;
  readonly shards?: readonly (RefObject<unknown> | HTMLElement)[];
  readonly [key: string]: unknown;
}

let locks = 0;
let saved: { overflow: string; paddingRight: string } | null = null;

function lock() {
  locks++;
  if (locks > 1) return;
  const root = document.documentElement;
  const body = document.body;
  const scrollbar = window.innerWidth - root.clientWidth;
  saved = { overflow: body.style.overflow, paddingRight: body.style.paddingRight };
  body.style.overflow = "hidden";
  if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
}

function unlock() {
  locks = Math.max(0, locks - 1);
  if (locks > 0 || saved === null) return;
  document.body.style.overflow = saved.overflow;
  document.body.style.paddingRight = saved.paddingRight;
  saved = null;
}

export const RemoveScroll = forwardRef<unknown, Props>(function RemoveScroll(props, ref) {
  const { as, children, enabled = true, allowPinchZoom: _pinch, shards: _shards, ...rest } = props;
  const Component = (as ?? "div") as AnyComponent;
  useEffect(() => {
    if (!enabled) return;
    lock();
    return unlock;
  }, [enabled]);
  return (
    <Component ref={ref} {...rest}>
      {children}
    </Component>
  );
});

export default RemoveScroll;
