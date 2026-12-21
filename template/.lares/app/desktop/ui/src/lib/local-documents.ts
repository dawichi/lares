/**
 * Local documents linked from Markdown (spec/ui.md, Links): a relative link to a PDF or a PNG,
 * JPEG or WebP image that sits in the brain is drawn as a chip that asks the desktop app to open it with the
 * system's own viewer. The dashboard never reads the file: it only knows the path, from the folder listing it
 * already walks (`vault_list`), so a link to a file that is not there, or that is not a plain document, stays
 * plain text. Anything outside the shown part of the brain (hidden, private, restricted or local-only folders,
 * unlisted source folders, framework folders, dot-files), an absolute path, a drive letter or a path that leaves the vault is
 * never a document. Pure, so it is unit-tested (test/local-documents.test.ts).
 */
import { joinVaultPath } from "./vault-links.ts";

/** The kinds of file a chip opens, by extension (lowercase, with the dot). */
export const LOCAL_DOCUMENT_KINDS: Readonly<Record<string, "pdf" | "image">> = {
  ".pdf": "pdf",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
};

/** Folders whose files are never offered: private data, local-only data, and framework output. */
const PROTECTED_FOLDER = /^(private|restricted|local-only|derived|mirrors|workspaces|node_modules)$/i;

const BUNDLE =
  /\.(app|appex|bundle|framework|kext|plugin|xpc|pkg|mpkg|prefpane|saver|wdgt|workflow|action|component)$/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

function extension(path: string): string {
  const name = path.split("/").at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

/** What kind of document a path is, or null when the dashboard never offers it. */
export function localDocumentKind(path: string): "pdf" | "image" | null {
  return LOCAL_DOCUMENT_KINDS[extension(path)] ?? null;
}

/**
 * Whether a vault-relative path may be offered as a local document: a supported extension, no empty, `.` or `..`
 * segment, no dot-file or dot-folder, no protected folder, no backslash or control character.
 */
export function isLocalDocumentPath(path: string): boolean {
  if (path === "" || CONTROL.test(path) || /[\\:<>"|?*]/.test(path) || localDocumentKind(path) === null) return false;
  // Only vault_list can supply a sources subfolder, after the owner has opted into it.
  if (/^sources\//i.test(path) && !/^sources\/[^/]+\//.test(path)) return false;
  return path
    .split("/")
    .every(
      (segment) =>
        segment !== "" && !segment.startsWith(".") && !PROTECTED_FOLDER.test(segment) && !BUNDLE.test(segment),
    );
}

/** The file name a chip shows: the last segment of the path, exactly as it is on disk. */
export function documentFileName(path: string): string {
  return path.split("/").at(-1) ?? path;
}

/**
 * The normalized vault path of the local document a link in the page at `from` names, or null when it names none:
 * relative to the page's own folder (`.` and `..` resolved, `#` and `?` dropped, `%` escapes decoded), and only when
 * the listing the dashboard read holds that exact file.
 */
export function resolveLocalDocument(from: string, target: string, documents: ReadonlySet<string>): string | null {
  if (SCHEME.test(target) || target.startsWith("#") || target.startsWith("/") || target.startsWith("\\")) return null;
  let clean = target.split("#")[0]?.split("?")[0] ?? "";
  try {
    clean = decodeURIComponent(clean);
  } catch {
    return null;
  }
  // A decoded `%2F…` or `%5C…` is as absolute as a typed one.
  if (clean === "" || clean.startsWith("/") || clean.includes("\\") || CONTROL.test(clean) || SCHEME.test(clean))
    return null;
  const path = joinVaultPath(from, clean);
  if (path === null || !isLocalDocumentPath(path) || !documents.has(path)) return null;
  return path;
}

/** What asking the app to open a document came to: it opened, the self-test checked it without opening, or it failed. */
export type OpenResult = "opened" | "checked" | "failed";

/**
 * Asks the desktop app to open a document (`open_local_document`, true when it opened). A self-test run answers
 * `false` after running the same checks, which is not a failure. A refusal or an error is one generic failure: the
 * reason, which can hold a path, is never shown.
 */
export async function openLocalDocument(
  path: string,
  invoke: (command: string, args: Record<string, unknown>) => Promise<unknown>,
): Promise<OpenResult> {
  try {
    const result = await invoke("open_local_document", { path });
    return result === true ? "opened" : result === false ? "checked" : "failed";
  } catch {
    return "failed";
  }
}
