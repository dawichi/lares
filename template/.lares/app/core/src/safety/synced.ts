/**
 * Cloud-synced folder classification (docs/security/platform-checks.md, Q-013). Pure: the CLI edge
 * collects the probe results (marker files, mount type, environment) and passes them in.
 */
import { type SafetyFinding, safetyFinding } from "./findings.ts";
import { ancestors, isWithin, normalizeAbsolute, type Platform } from "./paths.ts";

export interface SyncProbe {
  readonly platform: Platform;
  readonly home: string;
  /** Absolute vault path after realpath. */
  readonly vault: string;
  /** Relevant environment variables (OneDrive, OneDriveConsumer, OneDriveCommercial). */
  readonly env?: Readonly<Record<string, string>>;
  /** Marker entries found per ancestor directory (the vault included), e.g. `{ "/home/x/Sync": [".stfolder"] }`. */
  readonly markers?: Readonly<Record<string, readonly string[]>>;
  /** Contents of `~/.dropbox/info.json`, when it exists. */
  readonly dropboxInfo?: string | null;
  /** Entries of the iCloud Drive root on macOS; null when it doesn't exist. */
  readonly iCloudRoot?: readonly string[] | "unreadable" | null;
  /** Finder's iCloud flags (`defaults read com.apple.finder FXICloudDriveDesktop|Documents`); null when unreadable. */
  readonly finderICloud?: { readonly Desktop?: boolean | null; readonly Documents?: boolean | null } | null;
  /** The mount that contains the vault (Linux). */
  readonly mount?: { readonly fstype: string; readonly target: string } | null;
  /** The vault volume's label (Windows). */
  readonly volumeLabel?: string | null;
}

/** Marker entries the edge must look for in every ancestor directory. */
export const SYNC_MARKERS = [
  ".dropbox",
  ".dropbox.cache",
  ".stfolder",
  ".csync_journal.db",
  ".owncloudsync.log",
  ".sync/ID",
  ".megaignore",
] as const;
/** Nextcloud / ownCloud journals have a per-account hash in their name. */
export const NEXTCLOUD_JOURNAL = /^\._?sync_[0-9a-f]+\.db$/;

const MARKER_PROVIDERS: readonly [RegExp, string][] = [
  [/^\.dropbox(\.cache)?$/, "Dropbox"],
  [/^\.stfolder$/, "Syncthing"],
  [/^(\.csync_journal\.db|\.owncloudsync\.log)$/, "Nextcloud / ownCloud"],
  [NEXTCLOUD_JOURNAL, "Nextcloud / ownCloud"],
  [/^\.sync\/ID$/, "Resilio Sync"],
  [/^\.megaignore$/, "MEGA"],
];

const SYNCED_MOUNTS = new Set([
  "fuse.rclone",
  "fuse.gvfsd-fuse",
  "fuse.onedriver",
  "fuse.google-drive-ocamlfuse",
  "fuse.pcloud",
  "fuse.sshfs",
  "nfs",
  "nfs4",
  "cifs",
  "smb3",
  "smbfs",
  "9p",
  "davfs",
  "fuse.davfs",
]);
const LOCAL_FUSE = new Set(["fuse.gocryptfs", "fuse.encfs"]);

function join(base: string, rel: string): string {
  return `${base.replace(/[\\/]+$/, "")}/${rel}`;
}

function dropboxFolders(info: string): string[] {
  try {
    const parsed = JSON.parse(info) as unknown;
    if (typeof parsed !== "object" || parsed === null) return [];
    return Object.values(parsed as Record<string, unknown>)
      .map((account) =>
        typeof account === "object" && account !== null ? (account as Record<string, unknown>)["path"] : undefined,
      )
      .filter((path): path is string => typeof path === "string" && path !== "");
  } catch {
    return [];
  }
}

/** The first matching rule wins; null means no signature was found. */
export type SyncFinding = SafetyFinding & { readonly provider: string };

export function classifySyncedLocation(probe: SyncProbe): SyncFinding | null {
  const { platform, home, vault } = probe;
  const synced = (provider: string) =>
    safetyFinding("safety.synced-folder", `The vault is inside a folder synced by ${provider}: ${vault}`);
  const within = (dir: string) => isWithin(vault, dir, platform);

  if (platform === "darwin") {
    if (within(join(home, "Library/Mobile Documents"))) return { ...synced("iCloud Drive"), provider: "iCloud Drive" };
    if (within(join(home, "Library/CloudStorage")))
      return { ...synced("a File Provider client"), provider: "File Provider (Library/CloudStorage)" };
    if (within("/Volumes/GoogleDrive") || within("/Volumes/Google Drive"))
      return { ...synced("Google Drive"), provider: "Google Drive" };
    for (const folder of ["Desktop", "Documents"]) {
      if (!within(join(home, folder))) continue;
      const root = probe.iCloudRoot;
      const finder = probe.finderICloud?.[folder as "Desktop" | "Documents"];
      const provider = "iCloud Desktop & Documents";
      // Two independent signals: either one reporting sync is enough (verified "off" on macOS 15.5).
      if (finder === true || (Array.isArray(root) && root.includes(folder))) return { ...synced(provider), provider };
      if (root === "unreadable" && finder !== false) {
        return {
          ...safetyFinding(
            "safety.sync-unknown",
            `The vault is in ~/${folder}, and whether iCloud syncs it can't be confirmed. Move it to a folder directly in your home directory, or check System Settings > Apple Account > iCloud > iCloud Drive.`,
          ),
          provider,
        };
      }
    }
  }

  if (platform === "win32") {
    for (const name of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]) {
      const dir = probe.env?.[name];
      if (dir !== undefined && dir !== "" && within(dir)) return { ...synced("OneDrive"), provider: "OneDrive" };
    }
    if (probe.volumeLabel?.trim().toLowerCase() === "google drive")
      return { ...synced("Google Drive"), provider: "Google Drive" };
  }

  const markers = probe.markers ?? {};
  const markersByDir = new Map(
    Object.entries(markers).map(([dir, entries]) => [normalizeAbsolute(dir, platform), entries]),
  );
  for (const dir of ancestors(vault, platform)) {
    for (const entry of markersByDir.get(dir) ?? []) {
      const provider = MARKER_PROVIDERS.find(([pattern]) => pattern.test(entry))?.[1];
      if (provider !== undefined) return { ...synced(provider), provider };
    }
  }
  if (probe.dropboxInfo != null && dropboxFolders(probe.dropboxInfo).some(within))
    return { ...synced("Dropbox"), provider: "Dropbox" };

  const fstype = probe.mount?.fstype;
  if (platform === "linux" && fstype !== undefined) {
    const provider = `mount ${fstype}`;
    if (SYNCED_MOUNTS.has(fstype)) {
      return {
        ...safetyFinding(
          "safety.synced-folder",
          `The vault is on a ${fstype} mount (${probe.mount?.target}): a synced or network file system`,
        ),
        provider,
      };
    }
    if (fstype.startsWith("fuse.") && !LOCAL_FUSE.has(fstype)) {
      return {
        ...safetyFinding(
          "safety.sync-unknown",
          `The vault is on a ${fstype} mount (${probe.mount?.target}); check that it is a local file system`,
        ),
        provider,
      };
    }
  }
  return null;
}
