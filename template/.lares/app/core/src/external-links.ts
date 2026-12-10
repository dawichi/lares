/**
 * External links in notes (ADR 0020, spec/ui.md "Links"): which targets the dashboard may hand to the system
 * browser, and how a link is shown as a compact chip (a known-service icon plus a short label).
 *
 * The rule is deliberately narrow and character-level, so the desktop app's Rust opener
 * (`vault-access/src/external.rs`) checks exactly the same thing. Both run the shared cases in
 * fixtures/conformance/external-links.json. A target that fails the rule is never a link: the dashboard shows
 * it as plain text. Nothing here fetches anything: no favicon, no preview, no request of any kind.
 */

/** The longest URL the dashboard opens. */
export const MAX_EXTERNAL_URL = 2048;

export const LINK_SERVICES = ["github", "jira", "linear", "youtube", "notion", "figma", "web"] as const;
export type LinkService = (typeof LINK_SERVICES)[number];

export interface ExternalLink {
  /** The URL exactly as written (it passed the rule, so it is what the opener receives). */
  readonly url: string;
  readonly service: LinkService;
  /** A ticket key, `owner/repo#n`, or the domain. */
  readonly label: string;
}

const PREFIX = "https://";
/** Printable ASCII that never needs quoting in a URL; space and `"<>\^`{|}` are excluded. */
const URL_CHAR = /^[!#$%&'()*+,\-./0-9:;=?@A-Z[\]_a-z~]*$/;
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/** The host (lowercased) of an allowed URL, or null when the URL fails the rule. */
function allowedHost(url: string): string | null {
  if (url.length > MAX_EXTERNAL_URL || !url.startsWith(PREFIX) || !URL_CHAR.test(url)) return null;
  if (/%(?![0-9A-Fa-f]{2})/.test(url)) return null;
  const rest = url.slice(PREFIX.length);
  const end = rest.search(/[/?#]/);
  const authority = end < 0 ? rest : rest.slice(0, end);
  // No user name or password: `https://bank.example@evil.example/` must not be a link.
  if (authority === "" || authority.includes("@")) return null;
  const colon = authority.indexOf(":");
  const host = colon < 0 ? authority : authority.slice(0, colon);
  if (colon >= 0 && !/^[0-9]{1,5}$/.test(authority.slice(colon + 1))) return null;
  const labels = host.split(".");
  // A public DNS name: at least two labels and an alphabetic top level (no IP address, no `localhost`).
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return null;
  if (!/^[A-Za-z]{2,63}$/.test(labels.at(-1) ?? "")) return null;
  return host.toLowerCase();
}

/** True when the dashboard may open `url` in the system browser (https, a public host name, no credentials). */
export function isAllowedExternalUrl(url: string): boolean {
  return allowedHost(url) !== null;
}

function pathParts(url: string): string[] {
  const rest = url.slice(PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash < 0) return [];
  return rest
    .slice(slash + 1)
    .split(/[?#]/)[0]
    ?.split("/")
    .filter((p) => p !== "") as string[];
}

const JIRA_KEY = /^[A-Z][A-Z0-9_]{0,19}-[0-9]{1,9}$/;
const SEGMENT = /^[A-Za-z0-9_.-]{1,100}$/;

/** The chip for a URL, or null when the URL is not allowed (show it as plain text). */
export function externalLink(url: string): ExternalLink | null {
  const host = allowedHost(url);
  if (host === null) return null;
  const domain = host.replace(/^(?:www|m)\./, "");
  const parts = pathParts(url);
  const chip = (service: LinkService, label: string): ExternalLink => ({ url, service, label });

  if (domain === "github.com") {
    const [owner, repo, kind, number] = parts;
    if (owner !== undefined && repo !== undefined && SEGMENT.test(owner) && SEGMENT.test(repo)) {
      if ((kind === "issues" || kind === "pull") && number !== undefined && /^[0-9]{1,9}$/.test(number))
        return chip("github", `${owner}/${repo}#${number}`);
      return chip("github", `${owner}/${repo}`);
    }
    return chip("github", domain);
  }
  if (domain === "linear.app") {
    const key = parts[1] === "issue" ? parts[2] : undefined;
    return chip("linear", key !== undefined && JIRA_KEY.test(key) ? key : domain);
  }
  if (domain.endsWith(".atlassian.net") || domain.startsWith("jira.")) {
    const browse = parts[0] === "browse" ? parts[1] : undefined;
    const selected = /[?&]selectedIssue=([A-Z][A-Z0-9_]{0,19}-[0-9]{1,9})(?:[&#]|$)/.exec(url)?.[1];
    const key = browse !== undefined && JIRA_KEY.test(browse) ? browse : selected;
    return chip("jira", key ?? domain);
  }
  if (domain === "youtube.com" || domain === "youtu.be" || domain === "music.youtube.com")
    return chip("youtube", domain);
  if (domain === "notion.so" || domain === "notion.site" || domain.endsWith(".notion.site"))
    return chip("notion", domain);
  if (domain === "figma.com") return chip("figma", domain);
  return chip("web", domain);
}
