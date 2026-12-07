/**
 * Scheduler definitions for the daily `lares backup run` (LARES-032): a launchd agent (macOS), a systemd user
 * timer (Linux) and a Task Scheduler task (Windows). Generated as text; `lares backup schedule` writes them
 * and prints the command that activates them. Missed runs (machine asleep or off) run at the next start.
 */

export interface ScheduleInput {
  /** The vault name from manifest.yaml (kebab-case), used in labels and file names. */
  readonly vaultName: string;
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

export function launchdLabel(vaultName: string): string {
  return `lares.backup.${vaultName}`;
}

export function launchdDefinition(input: ScheduleInput): ScheduleDefinition {
  const label = launchdLabel(input.vaultName);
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

/** systemd quoting for ExecStart and Environment values: double quotes, with `\`, `"`, `$` and `%` escaped. */
function systemdQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "$$$$").replace(/%/g, "%%")}"`;
}

export function systemdDefinition(input: ScheduleInput): ScheduleDefinition {
  const unit = `lares-backup-${input.vaultName}`;
  const service = `[Unit]
Description=Lares backup of the ${input.vaultName} vault

[Service]
Type=oneshot
WorkingDirectory=${systemdQuote(input.vault)}
Environment=${systemdQuote(`PATH=${[...input.pathDirs, "/usr/local/bin", "/usr/bin", "/bin"].join(":")}`)}
ExecStart=${[input.shim, ...RUN_ARGS].map(systemdQuote).join(" ")}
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

export function taskSchedulerName(vaultName: string): string {
  return `Lares\\backup-${vaultName}`;
}

/**
 * Task Scheduler XML. `startDate` (YYYY-MM-DD) is the first day of the daily trigger. The file is written
 * as UTF-16 with a byte-order mark by the CLI, which `schtasks /Create /XML` expects.
 */
export function taskSchedulerDefinition(input: ScheduleInput, startDate: string): ScheduleDefinition {
  const name = taskSchedulerName(input.vaultName);
  const path = `lares\\backup-${input.vaultName}.xml`;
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
