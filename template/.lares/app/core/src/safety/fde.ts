/**
 * Full-disk encryption classification from recorded probe output (docs/security/platform-checks.md, Q-013).
 * Pure: the CLI edge runs the tools; a failed or missing probe is passed as null and gives "unknown".
 */
import { type SafetyFinding, safetyFinding } from "./findings.ts";

export type FdeStatus = "on" | "off" | "unknown";

export type FdeProbe =
  | { readonly platform: "darwin"; readonly fdesetup: string | null }
  | {
      readonly platform: "linux";
      /** `findmnt -n -r -o SOURCE,FSTYPE,TARGET -T <vault>` */
      readonly findmnt: string | null;
      /** `lsblk -s -n -r -o NAME,TYPE <source>`, when the source is a block device. */
      readonly lsblk?: string | null;
      /** `zfs get -H -o value encryption <dataset>`, when the file system is ZFS. */
      readonly zfs?: string | null;
    }
  | { readonly platform: "win32"; readonly bitlocker: string | null };

export interface LinuxMount {
  readonly source: string;
  readonly fstype: string;
  readonly target: string;
}

/** `findmnt -r` escapes spaces and other characters as `\xHH`. */
function unescapeFindmnt(field: string): string {
  return field.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

/** Parses one line of `findmnt -n -r -o SOURCE,FSTYPE,TARGET`. A btrfs `[/subvolume]` suffix is removed from the source. */
export function parseFindmnt(output: string | null): LinuxMount | null {
  const line = output?.split("\n").find((l) => l.trim() !== "");
  const [source, fstype, target] = line?.trim().split(" ") ?? [];
  if (source === undefined || fstype === undefined) return null;
  return {
    source: unescapeFindmnt(source).replace(/\[[^\]]*\]$/, ""),
    fstype,
    target: unescapeFindmnt(target ?? ""),
  };
}

const ENCRYPTED_FS = new Set(["ecryptfs", "fuse.gocryptfs", "fuse.encfs"]);
const PLAIN_DEVICE = /^(disk|part|lvm|md|raid\d*|loop)$/;

/** BitLockerProtection values (Shell property System.Volume.BitLockerProtection). */
const BITLOCKER: Readonly<Record<string, FdeStatus>> = {
  "1": "on",
  "3": "on",
  "6": "on",
  "2": "off",
  "4": "off",
  "5": "off",
  "8": "off",
};

export function classifyFde(probe: FdeProbe): FdeStatus {
  switch (probe.platform) {
    case "darwin": {
      const text = probe.fdesetup ?? "";
      if (/Decryption in progress/.test(text)) return "off";
      if (/^FileVault is On\./m.test(text)) return "on";
      if (/^FileVault is Off/m.test(text)) return "off";
      return "unknown";
    }
    case "win32":
      return BITLOCKER[(probe.bitlocker ?? "").trim()] ?? "unknown";
    case "linux": {
      const mount = parseFindmnt(probe.findmnt);
      if (mount === null) return "unknown";
      if (ENCRYPTED_FS.has(mount.fstype)) return "on";
      if (mount.fstype === "zfs") {
        const value = probe.zfs?.trim();
        if (value === undefined || value === "" || value === "-") return "unknown";
        return value === "off" ? "off" : "on";
      }
      if (!mount.source.startsWith("/dev/")) return "unknown";
      const types = (probe.lsblk ?? "")
        .split("\n")
        .map((l) => l.trim().split(" ")[1])
        .filter((t): t is string => t !== undefined && t !== "");
      if (types.length === 0) return "unknown";
      if (types.includes("crypt")) return "on";
      return types.every((t) => PLAIN_DEVICE.test(t)) ? "off" : "unknown";
    }
  }
}

/** The doctor finding for a status: null when encryption is on. */
export function fdeFinding(status: FdeStatus): SafetyFinding | null {
  if (status === "on") return null;
  return status === "off"
    ? safetyFinding(
        "safety.fde-off",
        "Full-disk encryption is off. Turn on FileVault (macOS), BitLocker or Device Encryption (Windows), or use LUKS (Linux).",
      )
    : safetyFinding(
        "safety.fde-unknown",
        "Full-disk encryption status could not be determined. Check that the disk holding the vault is encrypted.",
      );
}
