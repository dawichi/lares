/**
 * The real edges of `lares backup`: the Restic binary, the OS credential store, the password prompt and the
 * failure notification. Tests replace all of them (cli/test/backup.test.ts, scripts/e2e-setup.ts).
 */
import { mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import type { Platform } from "@lares/core";
import type { BackupDeps } from "./backup.ts";
import { encodePowerShell, platformCredentialStore } from "./credentials.ts";
import { type Runner, runProcess } from "./process.ts";
import { hostPlatform } from "./safety.ts";

/** Fixed notification commands; the message holds only the vault and target names (lowercase-with-dashes). */
export function notifyCommand(platform: Platform, title: string, message: string): string[] {
  const plain = (text: string) => text.replace(/[^\w .,:()-]/g, "");
  switch (platform) {
    case "darwin":
      return ["osascript", "-e", `display notification "${plain(message)}" with title "${plain(title)}"`];
    case "linux":
      return ["notify-send", "--urgency=critical", plain(title), plain(message)];
    case "win32":
      return [
        "powershell.exe",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        encodePowerShell(`$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
$x = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$t = $x.GetElementsByTagName('text')
$t.Item(0).AppendChild($x.CreateTextNode('${plain(title)}')) > $null
$t.Item(1).AppendChild($x.CreateTextNode('${plain(message)}')) > $null
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($x))`),
      ];
  }
}

/** One line from the terminal with echo off. The password travels through a pipe, never through argv. */
function promptHidden(platform: Platform, prompt: string): string | null {
  process.stderr.write(prompt);
  const cmd =
    platform === "win32"
      ? [
          "powershell.exe",
          "-NoProfile",
          "-Command",
          "$s = Read-Host -AsSecureString; [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)))",
        ]
      : [
          "sh",
          "-c",
          'stty -echo; trap "stty echo" EXIT INT TERM; IFS= read -r p; status=$?; stty echo; printf "%s" "$p"; exit $status',
        ];
  const out = Bun.spawnSync(cmd, { stdin: "inherit", stdout: "pipe", stderr: "inherit" });
  process.stderr.write("\n");
  return out.exitCode === 0 ? out.stdout.toString() : null;
}

export async function readPassword(platform: Platform, confirm: boolean): Promise<string | null> {
  if (!process.stdin.isTTY) {
    // Piped, for example from a password manager's CLI: the first line.
    const text = await Bun.stdin.text();
    return text.split(/\r?\n/)[0] ?? null;
  }
  const first = promptHidden(platform, "Repository password: ");
  if (first === null || !confirm) return first;
  const second = promptHidden(platform, "Repeat it: ");
  if (second !== first) {
    process.stderr.write("The passwords don't match.\n");
    return null;
  }
  return first;
}

/** The owner types `phrase` on their own terminal. Without one (an agent, a pipe, a script) it is never confirmed. */
export async function confirmTyped(message: string, phrase: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const reader = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  try {
    console.log(message);
    return (await reader.question(`Type "${phrase}" to confirm: `)).trim() === phrase;
  } catch {
    return false; // Ctrl+C or Ctrl+D at the prompt: not confirmed
  } finally {
    reader.close();
  }
}

export function defaultBackupDeps(
  env: Readonly<Record<string, string | undefined>>,
  run: Runner = runProcess,
): BackupDeps {
  const platform = hostPlatform();
  return {
    run,
    restic: Bun.which("restic"),
    store: platformCredentialStore(platform, run),
    notify: async (title, message) => {
      await run(notifyCommand(platform, title, message), { timeoutMs: 30_000 });
    },
    now: () => Date.now(),
    makeTempDir: () => mkdtempSync(join(tmpdir(), "lares-restore-")),
    env,
    readPassword: (confirm) => readPassword(platform, confirm),
    confirmTyped,
    platform,
    home: homedir(),
    pathDirs: [dirname(process.execPath)],
  };
}
