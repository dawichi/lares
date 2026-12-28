/**
 * Scheduler definitions for the daily `lares backup run` (LARES-032): a launchd agent (macOS), a systemd user
 * timer (Linux) and a Task Scheduler task (Windows). Generated as text; `lares backup schedule` writes them
 * and prints the command that activates them. Missed runs (machine asleep or off) run at the next start.
 *
 * Names: since v0.6.0 every definition is named after the vault and a `key` (a hash of the vault's folder with
 * symlinks resolved), so two vaults with the same name get two schedules, and two paths to one folder share one.
 * Without a key the name is the one used before v0.6.0 (vault name only); the CLI uses it only to update such a
 * definition in place when it runs this same vault.
 */

export interface ScheduleInput {
  /** The vault name from manifest.yaml (kebab-case), used in labels, file names and descriptions. */
  readonly vaultName: string;
  /**
   * Tells apart vaults with the same name (lowercase hex; the CLI hashes the vault's folder with symlinks
   * resolved, so two paths to one folder share it). Omitted only for the pre-v0.6.0 name.
   */
  readonly key?: string;
  /** Absolute vault path. */
  readonly vault: string;
  /** Absolute path of the vault's shim (`.lares/bin/lares`, or `lares.cmd` on Windows). */
  readonly shim: string;
  /** Folders the job needs on PATH (Bun and Restic), in order. */
  readonly pathDirs: readonly string[];
  /** Local time of day for the run. */
  readonly hour: number;
  readonly minute: number;
}

export interface ScheduleFile {
  /** Path relative to the user's home folder (Windows: relative to %LOCALAPPDATA%). */
  readonly path: string;
  readonly text: string;
}

export interface ScheduleDefinition {
  readonly files: readonly ScheduleFile[];
  /** What the user runs to activate it (never run by Lares tests). */
  readonly activate: string;
  /** What the user runs to remove it. */
  readonly deactivate: string;
}

export const RUN_ARGS = ["backup", "run", "--notify"] as const;

const pad = (n: number) => String(n).padStart(2, "0");

export function parseTimeOfDay(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (match === null) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

const xml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The vault name, plus the key when there is one: what every scheduler name is built from. */
const baseName = (vaultName: string, key: string | undefined) =>
  key === undefined ? vaultName : `${vaultName}-${key}`;

export function launchdLabel(vaultName: string, key?: string): string {
  return `lares.backup.${baseName(vaultName, key)}`;
}

export function launchdDefinition(input: ScheduleInput): ScheduleDefinition {
  const label = launchdLabel(input.vaultName, input.key);
  const path = `Library/LaunchAgents/${label}.plist`;
  const log = `${input.vault}/.lares/state/backup.log`;
  const args = [input.shim, ...RUN_ARGS].map((a) => `\t\t<string>${xml(a)}</string>`).join("\n");
  const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>Label</key>
\t<string>${xml(label)}</string>
\t<key>ProgramArguments</key>
\t<array>
${args}
\t</array>
\t<key>WorkingDirectory</key>
\t<string>${xml(input.vault)}</string>
\t<key>EnvironmentVariables</key>
\t<dict>
\t\t<key>PATH</key>
\t\t<string>${xml([...input.pathDirs, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"))}</string>
\t</dict>
\t<key>StartCalendarInterval</key>
\t<dict>
\t\t<key>Hour</key>
\t\t<integer>${input.hour}</integer>
\t\t<key>Minute</key>
\t\t<integer>${input.minute}</integer>
\t</dict>
\t<key>ProcessType</key>
\t<string>Background</string>
\t<key>StandardOutPath</key>
\t<string>${xml(log)}</string>
\t<key>StandardErrorPath</key>
\t<string>${xml(log)}</string>
</dict>
</plist>
`;
  return {
    files: [{ path, text }],
    activate: `launchctl bootstrap gui/$(id -u) ~/${path}`,
    deactivate: `launchctl bootout gui/$(id -u)/${label}`,
  };
}

/** systemd's double-quoted word, with `\\`, `"` and `%` (specifiers) escaped. For Environment=. */
function systemdQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%")}"`;
}

/** An ExecStart= word: quoted as above, and `$` doubled, since ExecStart= (unlike Environment=) expands `$NAME`. */
function systemdExecWord(value: string): string {
  return systemdQuote(value).replace(/\$/g, "$$$$");
}

/**
 * Why `path` can't be written as a WorkingDirectory= value, or null. That setting takes the path as written,
 * after specifier expansion (`%` is written `%%`): systemd removes no quotes there (a quoted path is not
 * absolute, so the unit would never start) and trims surrounding whitespace, and a trailing `\` continues the
 * line. A path with any of these, or a control character, is refused instead of written differently.
 */
export function systemdPathProblem(path: string): string | null {
  if (!path.startsWith("/")) return "it is not an absolute path";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this rejects
  if (/[\x00-\x1f\x7f]/.test(path)) return "it contains a control character (a line break, a tab)";
  if (path !== path.trim()) return "it starts or ends with a space";
  if (path.includes("\\")) return "it contains a backslash";
  return null;
}

export function systemdUnitName(vaultName: string, key?: string): string {
  return `lares-backup-${baseName(vaultName, key)}`;
}

/** Throws when the vault folder can't be written as WorkingDirectory= (check `systemdPathProblem` first). */
export function systemdDefinition(input: ScheduleInput): ScheduleDefinition {
  const problem = systemdPathProblem(input.vault);
  if (problem !== null) throw new Error(`The vault folder can't be used in a systemd unit: ${problem}.`);
  const unit = systemdUnitName(input.vaultName, input.key);
  const service = `[Unit]
Description=Lares backup of the ${input.vaultName} vault

[Service]
Type=oneshot
WorkingDirectory=${input.vault.replace(/%/g, "%%")}
Environment=${systemdQuote(`PATH=${[...input.pathDirs, "/usr/local/bin", "/usr/bin", "/bin"].join(":")}`)}
ExecStart=${[input.shim, ...RUN_ARGS].map(systemdExecWord).join(" ")}
`;
  const timer = `[Unit]
Description=Daily Lares backup of the ${input.vaultName} vault

[Timer]
OnCalendar=*-*-* ${pad(input.hour)}:${pad(input.minute)}:00
Persistent=true
RandomizedDelaySec=10m

[Install]
WantedBy=timers.target
`;
  return {
    files: [
      { path: `.config/systemd/user/${unit}.service`, text: service },
      { path: `.config/systemd/user/${unit}.timer`, text: timer },
    ],
    activate: `systemctl --user daemon-reload && systemctl --user enable --now ${unit}.timer`,
    deactivate: `systemctl --user disable --now ${unit}.timer`,
  };
}

export function taskSchedulerName(vaultName: string, key?: string): string {
  return `Lares\\backup-${baseName(vaultName, key)}`;
}

/**
 * Task Scheduler XML. `startDate` (YYYY-MM-DD) is the first day of the daily trigger. The file is written
 * as UTF-16 with a byte-order mark by the CLI, which `schtasks /Create /XML` expects.
 */
export function taskSchedulerDefinition(input: ScheduleInput, startDate: string): ScheduleDefinition {
  const name = taskSchedulerName(input.vaultName, input.key);
  const path = `lares\\backup-${baseName(input.vaultName, input.key)}.xml`;
  const text = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Daily Lares backup of the ${xml(input.vaultName)} vault</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>${startDate}T${pad(input.hour)}:${pad(input.minute)}:00</StartBoundary>
      <ScheduleByDay>
        <DaysInterval>1</DaysInterval>
      </ScheduleByDay>
    </CalendarTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <StartWhenAvailable>true</StartWhenAvailable>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <ExecutionTimeLimit>PT4H</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(input.shim)}</Command>
      <Arguments>${RUN_ARGS.join(" ")}</Arguments>
      <WorkingDirectory>${xml(input.vault)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
  return {
    files: [{ path, text }],
    activate: `schtasks /Create /TN "${name}" /XML "%LOCALAPPDATA%\\${path}" /F`,
    deactivate: `schtasks /Delete /TN "${name}" /F`,
  };
}

export type SchedulerKind = "launchd" | "systemd" | "task-scheduler";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The name of a definition's first file, around its `<vault>[-<key>]` part (see `scheduleFileKey`). */
const FILE_NAME: Record<SchedulerKind, readonly [prefix: string, suffix: string]> = {
  launchd: ["lares.backup.", ".plist"],
  systemd: ["lares-backup-", ".service"],
  "task-scheduler": ["backup-", ".xml"],
};

/**
 * Whether `fileName` is the first file of a definition of a vault called `vaultName` (the plist, the `.service`,
 * the task XML), and which key it carries: `{ key }` (a hash, lowercase), `{ key: undefined }` for the name used
 * before v0.6.0 (vault name only), or null for any other file. Lets the CLI find the definitions of this vault
 * name that sit at other keys, for example after the vault folder was moved. Keys are 32 hex digits; 8 digits
 * (an unreleased development build) are read too.
 */
export function scheduleFileKey(
  kind: SchedulerKind,
  vaultName: string,
  fileName: string,
): { readonly key: string | undefined } | null {
  const [prefix, suffix] = FILE_NAME[kind];
  const windows = kind === "task-scheduler";
  const match = new RegExp(
    `^${escapeRegExp(prefix)}${escapeRegExp(vaultName)}(?:-([0-9a-f]{8}(?:[0-9a-f]{24})?))?${escapeRegExp(suffix)}$`,
    windows ? "i" : "",
  ).exec(fileName);
  if (match === null) return null;
  return { key: match[1]?.toLowerCase() };
}

const unxml = (text: string) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/**
 * The vault folder an existing definition runs in (its working directory), or null when it can't be read: the
 * first file of a definition (the plist, the .service, the task XML as text). Reads both the current systemd
 * form and the quoted one written before v0.6.0. Used to decide whose definition a file is before replacing it.
 */
export function scheduleWorkingDirectory(kind: SchedulerKind, text: string): string | null {
  switch (kind) {
    case "launchd": {
      const match = /<key>WorkingDirectory<\/key>\s*<string>([^<]*)<\/string>/.exec(text);
      return match?.[1] === undefined ? null : unxml(match[1]);
    }
    case "task-scheduler": {
      const match = /<WorkingDirectory>([^<]*)<\/WorkingDirectory>/.exec(text);
      return match?.[1] === undefined ? null : unxml(match[1]);
    }
    case "systemd": {
      const match = /^WorkingDirectory=(.*)$/m.exec(text);
      const value = match?.[1];
      if (value === undefined || value === "") return null;
      if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
        // The pre-v0.6.0 form: quoted, with `\\`, `\"`, `$$` and `%%` escaped.
        return value
          .slice(1, -1)
          .replace(/\\(["\\])/g, "$1")
          .replace(/\$\$/g, "$")
          .replace(/%%/g, "%");
      }
      return value.replace(/%%/g, "%");
    }
  }
}
