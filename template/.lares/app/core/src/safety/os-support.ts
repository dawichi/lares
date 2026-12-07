/**
 * Is the operating system still getting vendor security updates? (`safety.os-unsupported`, a warning like
 * `safety.fde-off`.) Pure: the CLI edge reads the version; today's date is passed in.
 *
 * End-of-support dates as of 2026-12-07, from the vendors' published lifecycles as collected by
 * endoflife.date. They are upstream data: each Lares release refreshes them. A version missing from the
 * table (newer than the table, or an unlisted distribution) is "unknown" and gives no finding.
 * Rules and limits: docs/security/platform-checks.md.
 */
import { type SafetyFinding, safetyFinding } from "./findings.ts";

export const OS_SUPPORT_AS_OF = "2026-12-07";

export type OsProbe =
  | { readonly platform: "darwin"; readonly productVersion: string | null }
  | {
      readonly platform: "win32";
      /** `CurrentBuild` from HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion. */
      readonly build: number | null;
      /** `EditionID` from the same key: Professional, Core, Enterprise, Education, EnterpriseS, IoTEnterpriseS… */
      readonly edition: string | null;
    }
  | { readonly platform: "linux"; readonly osRelease: string | null };

export type OsSupport =
  | { readonly status: "supported"; readonly name: string; readonly until: string | null }
  | { readonly status: "unsupported"; readonly name: string; readonly ended: string | null }
  | { readonly status: "unknown"; readonly name: string | null };

/** null: still supported with no announced end. */
const MACOS: Readonly<Record<string, { name: string; eol: string | null }>> = {
  "27": { name: "macOS 27", eol: null },
  "26": { name: "macOS 26 Tahoe", eol: null },
  "15": { name: "macOS 15 Sequoia", eol: null },
  "14": { name: "macOS 14 Sonoma", eol: "2026-09-14" },
  "13": { name: "macOS 13 Ventura", eol: "2025-09-15" },
  "12": { name: "macOS 12 Monterey", eol: "2024-09-16" },
  "11": { name: "macOS 11 Big Sur", eol: "2023-09-26" },
};

/** Windows by build: end of servicing for Home/Pro, Enterprise/Education, and LTSC editions. */
const WINDOWS: readonly { build: number; name: string; home: string; enterprise: string; ltsc?: string }[] = [
  { build: 28000, name: "Windows 11 26H1", home: "2028-03-14", enterprise: "2029-03-13" },
  { build: 26300, name: "Windows 11 26H2", home: "2028-10-10", enterprise: "2029-10-09" },
  { build: 26200, name: "Windows 11 25H2", home: "2027-10-12", enterprise: "2028-10-10" },
  { build: 26100, name: "Windows 11 24H2", home: "2026-10-13", enterprise: "2027-10-12", ltsc: "2029-10-09" },
  { build: 22631, name: "Windows 11 23H2", home: "2025-11-11", enterprise: "2026-11-10" },
  { build: 22621, name: "Windows 11 22H2", home: "2024-10-08", enterprise: "2025-10-14" },
  { build: 22000, name: "Windows 11 21H2", home: "2023-10-10", enterprise: "2024-10-08" },
  { build: 19045, name: "Windows 10 22H2", home: "2025-10-14", enterprise: "2025-10-14" },
  { build: 19044, name: "Windows 10 21H2", home: "2023-06-13", enterprise: "2024-06-11", ltsc: "2027-01-12" },
  { build: 17763, name: "Windows 10 1809", home: "2020-11-10", enterprise: "2021-05-11", ltsc: "2029-01-09" },
  { build: 14393, name: "Windows 10 1607", home: "2018-04-10", enterprise: "2019-04-09", ltsc: "2026-10-13" },
];
const WINDOWS_LATEST_KNOWN = 28000;

/** Linux distributions by `ID` and `VERSION_ID` (os-release). Debian counts Debian LTS; Ubuntu standard support. */
const LINUX: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  ubuntu: {
    "26.10": "2027-07-15",
    "26.04": "2031-05-29",
    "25.10": "2026-07-01",
    "25.04": "2026-01-17",
    "24.10": "2025-07-10",
    "24.04": "2029-05-31",
    "22.04": "2027-06-01",
    "20.04": "2025-05-31",
  },
  debian: { "13": "2030-06-30", "12": "2028-06-30", "11": "2026-08-31", "10": "2024-06-30" },
  fedora: {
    "45": "2027-12-08",
    "44": "2027-06-02",
    "43": "2026-12-01",
    "42": "2026-05-27",
    "41": "2025-12-15",
    "40": "2025-05-13",
  },
};
const LINUX_NAMES: Readonly<Record<string, string>> = { ubuntu: "Ubuntu", debian: "Debian", fedora: "Fedora" };

function judge(name: string, eol: string | null, today: string): OsSupport {
  if (eol === null || eol > today) return { status: "supported", name, until: eol };
  return { status: "unsupported", name, ended: eol };
}

/** Values of an os-release file (`KEY=value`, optionally quoted). */
export function parseOsRelease(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match?.[1] !== undefined) values[match[1]] = (match[2] ?? "").replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

export function classifyOsSupport(probe: OsProbe, today: string): OsSupport {
  switch (probe.platform) {
    case "darwin": {
      const parts = probe.productVersion?.trim().split(".") ?? [];
      // 10.x and 11+ number their major versions differently.
      const major = parts[0] === "10" ? `${parts[0]}.${parts[1] ?? ""}` : parts[0];
      if (major === undefined || major === "") return { status: "unknown", name: null };
      const known = MACOS[major];
      if (known !== undefined) return judge(known.name, known.eol, today);
      // Older than the table (10.x) is long out of support; newer than the table is unknown.
      return major.startsWith("10.")
        ? { status: "unsupported", name: `macOS ${major}`, ended: null }
        : { status: "unknown", name: `macOS ${major}` };
    }
    case "win32": {
      if (probe.build === null) return { status: "unknown", name: null };
      const edition = probe.edition ?? "";
      const ltsc = /EnterpriseS|IoTEnterprise/i.test(edition);
      const enterprise = /Enterprise|Education/i.test(edition);
      const row = WINDOWS.find((r) => r.build === probe.build);
      if (row === undefined) {
        const name = `Windows build ${probe.build}`;
        // An unlisted build older than Windows 10 21H2 is long out of support, except an LTSC edition.
        return probe.build < 19044 && !ltsc && probe.build < WINDOWS_LATEST_KNOWN
          ? { status: "unsupported", name, ended: null }
          : { status: "unknown", name };
      }
      const eol = ltsc && row.ltsc !== undefined ? row.ltsc : enterprise ? row.enterprise : row.home;
      const label = ltsc && row.ltsc !== undefined ? `${row.name} LTSC` : row.name;
      return judge(label, eol, today);
    }
    case "linux": {
      if (probe.osRelease === null) return { status: "unknown", name: null };
      const release = parseOsRelease(probe.osRelease);
      const id = release["ID"] ?? "";
      const version = release["VERSION_ID"] ?? "";
      const name = `${LINUX_NAMES[id] ?? id} ${version}`.trim();
      const eol = LINUX[id]?.[version];
      return eol === undefined ? { status: "unknown", name: name === "" ? null : name } : judge(name, eol, today);
    }
  }
}

export function osSupportFinding(support: OsSupport): SafetyFinding | null {
  if (support.status !== "unsupported") return null;
  return safetyFinding(
    "safety.os-unsupported",
    `${support.name} ${support.ended === null ? "no longer receives security updates" : `stopped receiving security updates on ${support.ended}`}. Upgrade the operating system: full-disk encryption and the vault's other protections rely on a patched system.`,
  );
}
