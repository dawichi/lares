/**
 * An external link as a compact chip (spec/ui.md, Links; ADR 0020): a service icon and a short label (a ticket
 * key, `owner/repo#n`, or the domain), so the real destination is always visible. The icons are drawn here or
 * come from the bundled Lucide set: nothing is fetched, no favicon and no preview.
 *
 * - Desktop: a click asks the app to open the URL in the system browser (`open_external_link`, https only,
 *   checked again in Rust). The window itself never navigates away (main.rs, `on_navigation`).
 * - Web mode: a plain link to a new tab with `rel="noopener noreferrer"` and no referrer.
 */
import type { ExternalLink, LinkService } from "@lares/core";
import BookMarked from "lucide-react/icons/book-marked";
import CircleDot from "lucide-react/icons/circle-dot";
import GitPullRequest from "lucide-react/icons/git-pull-request";
import Globe from "lucide-react/icons/globe";
import type { MouseEvent, ReactNode } from "react";
import { DESKTOP, invoke } from "../ipc.ts";
import { cn } from "../lib/utils.ts";

const SIZE = 14;

/** A 24×24 outline glyph in the Lucide style (2 px strokes, round joins), in the current text colour. */
function Glyph(props: { readonly children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      width={SIZE}
      height={SIZE}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {props.children}
    </svg>
  );
}

/** Jira: two stacked diamonds. */
const JiraIcon = () => (
  <Glyph>
    <path d="M12 3 7.5 7.5 12 12l4.5-4.5z" />
    <path d="M12 12 7.5 16.5 12 21l4.5-4.5z" />
  </Glyph>
);

/** Linear: a circle crossed by parallel diagonal strokes. */
const LinearIcon = () => (
  <Glyph>
    <circle cx="12" cy="12" r="9" />
    <path d="M5.6 13.6 10.4 18.4M4.5 9.5l10 10M7.5 6l10.5 10.5M11 3.6l9.4 9.4" />
  </Glyph>
);

/** YouTube: a rounded screen with a play triangle. */
const YouTubeIcon = () => (
  <Glyph>
    <rect x="2.5" y="5" width="19" height="14" rx="4" />
    <path d="m10 9.2 5 2.8-5 2.8z" fill="currentColor" />
  </Glyph>
);

/** Notion: a page block with an N. */
const NotionIcon = () => (
  <Glyph>
    <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
    <path d="M9 16V8l6 8V8" />
  </Glyph>
);

/** Figma: five round shapes in two columns. */
const FigmaIcon = () => (
  <Glyph>
    <path d="M12 3H9a3 3 0 0 0 0 6h3z" />
    <path d="M12 9H9a3 3 0 0 0 0 6h3z" />
    <path d="M12 15H9a3 3 0 1 0 3 3z" />
    <path d="M12 3h3a3 3 0 0 1 0 6h-3z" />
    <circle cx="15" cy="12" r="3" />
  </Glyph>
);

function GitHubIcon(props: { readonly label: string }) {
  const icon = { "aria-hidden": true, size: SIZE, strokeWidth: 2 } as const;
  if (/#\d+$/.test(props.label)) return <CircleDot {...icon} />;
  if (props.label.includes("/")) return <BookMarked {...icon} />;
  return <GitPullRequest {...icon} />;
}

export const SERVICE_NAMES: Readonly<Record<LinkService, string>> = {
  github: "GitHub",
  jira: "Jira",
  linear: "Linear",
  youtube: "YouTube",
  notion: "Notion",
  figma: "Figma",
  web: "Web",
};

export function ServiceIcon(props: { readonly link: ExternalLink }) {
  switch (props.link.service) {
    case "github":
      return <GitHubIcon label={props.link.label} />;
    case "jira":
      return <JiraIcon />;
    case "linear":
      return <LinearIcon />;
    case "youtube":
      return <YouTubeIcon />;
    case "notion":
      return <NotionIcon />;
    case "figma":
      return <FigmaIcon />;
    case "web":
      return <Globe aria-hidden="true" size={SIZE} strokeWidth={2} />;
  }
}

function openInBrowser(event: MouseEvent<HTMLAnchorElement>, url: string) {
  if (!DESKTOP) return; // web mode: the browser opens a new tab (noopener, noreferrer)
  event.preventDefault();
  invoke<boolean>("open_external_link", { url }).catch(() => {
    // Refused by the Rust rule: nothing opens. The chip was only drawn for a URL that passed the same rule.
  });
}

export function LinkChip(props: { readonly link: ExternalLink; readonly className?: string }) {
  const { link } = props;
  const service = SERVICE_NAMES[link.service];
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      title={link.url}
      aria-label={`${link.service === "web" ? link.label : `${service}: ${link.label}`} (opens in your browser)`}
      data-external-link={link.service}
      onClick={(event) => openInBrowser(event, link.url)}
      className={cn(
        "mx-0.5 inline-flex max-w-full items-center gap-1 rounded-md border bg-muted/60 px-1.5 py-px align-baseline font-mono text-[0.8em] leading-5 text-foreground no-underline transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
        props.className,
      )}
    >
      <ServiceIcon link={link} />
      <span className="truncate">{link.label}</span>
    </a>
  );
}
