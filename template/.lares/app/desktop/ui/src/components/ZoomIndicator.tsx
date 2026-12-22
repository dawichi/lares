/**
 * The percentage that appears briefly after the desktop zoom changes, from the keyboard or Settings. It is a polite
 * live region, so a screen reader hears the new zoom too, and it shows again when the same zoom is asked for again
 * (a press at either end of the range). It shows nothing in web mode, where the browser zooms itself.
 */
import { useEffect, useState } from "react";
import { useSettings, type ZoomNotice } from "../settings.tsx";

/** How long the percentage stays on screen. */
export const ZOOM_INDICATOR_MS = 1200;

export function ZoomIndicator() {
  const { zoomAvailable, zoomNotice } = useSettings();
  const [shown, setShown] = useState<ZoomNotice | null>(null);
  useEffect(() => {
    if (zoomNotice === null) return;
    setShown(zoomNotice);
    const timer = window.setTimeout(() => setShown(null), ZOOM_INDICATOR_MS);
    return () => window.clearTimeout(timer);
  }, [zoomNotice]);
  if (!zoomAvailable) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center"
      data-zoom-indicator-region=""
    >
      {shown !== null && (
        <span
          data-zoom-indicator=""
          className="rounded-lg border bg-popover px-3 py-1.5 text-sm font-medium text-popover-foreground tabular-nums shadow-lg"
        >
          {shown.percent}%
        </span>
      )}
    </div>
  );
}
