/** Running external tools from the CLI edge. A tool that is missing, fails to start or times out gives null. */

export interface RunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type Runner = (
  cmd: readonly string[],
  options?: {
    readonly cwd?: string;
    readonly stdin?: string;
    /** Added to the inherited environment, or the whole environment with `replaceEnv`. */
    readonly env?: Readonly<Record<string, string>>;
    readonly replaceEnv?: boolean;
    /** Default: PROBE_TIMEOUT_MS. */
    readonly timeoutMs?: number;
  },
) => Promise<RunResult | null>;

export const PROBE_TIMEOUT_MS = 5_000;
/** `bun install` and builds (setup, upgrade, reset): slow networks and first installs take minutes. */
export const INSTALL_TIMEOUT_MS = 15 * 60_000;
/** A commit through the Git floor (the pre-commit hook runs doctor). */
export const COMMIT_TIMEOUT_MS = 120_000;

/**
 * Why a command failed, telling apart a missing program, a timeout (or another stop) and a non-zero exit.
 * The Runner gives null for the first two; a program found on PATH that gave null timed out or was stopped.
 */
export function failureReason(
  cmd: readonly string[],
  result: RunResult | null,
  timeoutMs: number,
  which: (bin: string) => string | null = Bun.which,
): string {
  const bin = cmd[0] ?? "";
  if (result === null) {
    if (which(bin) === null) return `${bin} was not found on PATH. Install it, then retry.`;
    const minutes = timeoutMs >= 60_000 ? `${Math.round(timeoutMs / 60_000)} min` : `${timeoutMs / 1000} s`;
    return `${cmd.join(" ")} did not finish within ${minutes} (timed out or was stopped). Check the network, then retry.`;
  }
  const output = `${result.stderr}${result.stdout}`.trim();
  return `${cmd.join(" ")} exited with code ${result.code}${output === "" ? "." : `:\n${output}`}`;
}

export const runProcess: Runner = async (cmd, options = {}) => {
  try {
    const proc = Bun.spawn([...cmd], {
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.env !== undefined
        ? { env: options.replaceEnv === true ? { ...options.env } : { ...process.env, ...options.env } }
        : {}),
      stdin: options.stdin !== undefined ? new TextEncoder().encode(options.stdin) : "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: options.timeoutMs ?? PROBE_TIMEOUT_MS,
    });
    const output = Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    const code = await proc.exited;
    // Stopped by the timeout or another signal. A child of the stopped program (a Git hook, for one) may still hold
    // the pipes open and outlive it: waiting for them would hold this call far past its timeout, so it does not wait.
    if (proc.signalCode !== null) {
      output.catch(() => undefined);
      return null;
    }
    const [stdout, stderr] = await output;
    return { code, stdout, stderr };
  } catch {
    return null;
  }
};
