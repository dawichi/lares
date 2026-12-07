/**
 * The Restic password in the OS credential store (Q-006, LARES-032). Restic reads it through
 * `RESTIC_PASSWORD_COMMAND`, so the password never appears in argv, in an environment variable, in a log or in
 * a file inside the vault. Storing it sends it on the store tool's stdin, never in its arguments.
 *
 * Tests use a fake store (cli/test/fake-credentials.ts). The real stores are checked as text only: the
 * maintainer verifies them on each OS before the publish gate (docs/operations/backup.md).
 */
import type { Platform } from "@lares/core";
import type { Runner } from "./process.ts";

export const CREDENTIAL_SERVICE = "lares-restic";

export type StoreResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

export interface CredentialStore {
  /** Shown to the user ("macOS Keychain"). */
  readonly label: string;
  /** The command Restic runs to print the password (the value of RESTIC_PASSWORD_COMMAND). */
  passwordCommand(account: string): string;
  /** Saves (or replaces) the password for an account. */
  store(account: string, password: string): Promise<StoreResult>;
}

const hex = (text: string) => [...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** macOS Keychain through `security`. `security -i` reads the command from stdin; `-X` takes the password as hex. */
export function keychainStore(run: Runner): CredentialStore {
  return {
    label: "macOS Keychain",
    passwordCommand: (account) => `security find-generic-password -s ${CREDENTIAL_SERVICE} -a ${account} -w`,
    async store(account, password) {
      const command = `add-generic-password -U -s ${CREDENTIAL_SERVICE} -a ${account} -l ${CREDENTIAL_SERVICE} -X ${hex(password)}\n`;
      const out = await run(["security", "-i"], { stdin: command, timeoutMs: 60_000 });
      if (out === null) return { ok: false, message: "`security` could not be run." };
      if (out.code !== 0 || /error/i.test(out.stderr)) {
        return { ok: false, message: `The Keychain refused the password (security exit ${out.code}).` };
      }
      return { ok: true };
    },
  };
}

/** Secret Service (GNOME Keyring, KWallet) through `secret-tool`, which reads the password from stdin. */
export function secretServiceStore(run: Runner): CredentialStore {
  return {
    label: "Secret Service",
    passwordCommand: (account) => `secret-tool lookup service ${CREDENTIAL_SERVICE} account ${account}`,
    async store(account, password) {
      const out = await run(
        ["secret-tool", "store", `--label=Lares backup ${account}`, "service", CREDENTIAL_SERVICE, "account", account],
        { stdin: password, timeoutMs: 60_000 },
      );
      if (out === null) return { ok: false, message: "`secret-tool` could not be run (install libsecret-tools)." };
      if (out.code !== 0) return { ok: false, message: `secret-tool failed (exit ${out.code}).` };
      return { ok: true };
    },
  };
}

const CRED_TYPES = `Add-Type -Namespace Lares -Name Cred -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct CREDENTIAL {
  public int Flags; public int Type; public string TargetName; public string Comment;
  public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
  public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
  public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
}
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CredRead(string target, int type, int flags, out IntPtr credential);
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CredWrite(ref CREDENTIAL credential, int flags);
[DllImport("advapi32.dll")]
public static extern void CredFree(IntPtr credential);
'@`;

/** PowerShell's -EncodedCommand: base64 of UTF-16LE. Keeps the script out of quoting rules. */
export function encodePowerShell(script: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < script.length; i++) {
    const code = script.charCodeAt(i);
    bytes.push(code & 0xff, code >> 8);
  }
  return btoa(String.fromCharCode(...bytes));
}

const psString = (text: string) => `'${text.replace(/'/g, "''")}'`;

export function windowsReadScript(account: string): string {
  const target = psString(`${CREDENTIAL_SERVICE}:${account}`);
  return `$ErrorActionPreference = 'Stop'
${CRED_TYPES}
$p = [IntPtr]::Zero
if (-not [Lares.Cred]::CredRead(${target}, 1, 0, [ref]$p)) { exit 1 }
$c = [Runtime.InteropServices.Marshal]::PtrToStructure($p, [type][Lares.Cred+CREDENTIAL])
[Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringUni($c.CredentialBlob, $c.CredentialBlobSize / 2))
[Lares.Cred]::CredFree($p)`;
}

export function windowsWriteScript(account: string): string {
  const target = psString(`${CREDENTIAL_SERVICE}:${account}`);
  return `$ErrorActionPreference = 'Stop'
${CRED_TYPES}
$secret = [Console]::In.ReadToEnd()
$c = New-Object Lares.Cred+CREDENTIAL
$c.Type = 1; $c.Persist = 2; $c.TargetName = ${target}; $c.UserName = ${psString(account)}
$c.CredentialBlob = [Runtime.InteropServices.Marshal]::StringToCoTaskMemUni($secret)
$c.CredentialBlobSize = $secret.Length * 2
try { if (-not [Lares.Cred]::CredWrite([ref]$c, 0)) { exit 1 } }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeCoTaskMemUnicode($c.CredentialBlob) }`;
}

/** Windows Credential Manager (generic credential "lares-restic:<account>") through PowerShell and advapi32. */
export function credentialManagerStore(run: Runner): CredentialStore {
  const ps = ["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand"];
  return {
    label: "Windows Credential Manager",
    passwordCommand: (account) => [...ps, encodePowerShell(windowsReadScript(account))].join(" "),
    async store(account, password) {
      const out = await run([...ps, encodePowerShell(windowsWriteScript(account))], {
        stdin: password,
        timeoutMs: 60_000,
      });
      if (out === null) return { ok: false, message: "PowerShell could not be run." };
      if (out.code !== 0) return { ok: false, message: `Credential Manager refused the password (exit ${out.code}).` };
      return { ok: true };
    },
  };
}

export function platformCredentialStore(platform: Platform, run: Runner): CredentialStore {
  switch (platform) {
    case "darwin":
      return keychainStore(run);
    case "linux":
      return secretServiceStore(run);
    case "win32":
      return credentialManagerStore(run);
  }
}
