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
    /** Lets the caller stop this one invocation's process and wait for it to end (see ChildControl). */
    readonly control?: ChildControl;
  },
) => Promise<RunResult | null>;

/** The process a Runner started, as a ChildControl sees it. */
export interface ChildHandle {
  readonly pid: number;
  kill(signal: NodeJS.Signals): void;
  /** Settles once the process has ended. */
  readonly exited: Promise<unknown>;
}

export type StopOutcome =
  /** No process was started, or it had already ended. */
  | "none"
  /** The process ended after the signal (or after SIGKILL). */
  | "stopped"
  /** It still had not ended after SIGKILL and the wait: it may still be running. */
  | "alive";

/**
 * Per-invocation cancellation. A Runner given a control registers the process it starts, and starts none once the
 * control is cancelled. `stop` sends a signal to that one process (never to its group or to this process), waits a
 * bounded time, then sends SIGKILL and waits again, so a caller can know the process is gone before acting on what
 * it was writing.
 */
export class ChildControl {
  private child: ChildHandle | null = null;
  private ended: Promise<unknown> | null = null;
  private cancelledFlag = false;

  constructor(private readonly onStart?: (child: ChildHandle) => void) {}

  get cancelled(): boolean {
    return this.cancelledFlag;
  }

  /** The running process's ID, or null. */
  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  /** Called by a Runner right after it started the process. */
  attach(child: ChildHandle): void {
    this.child = child;
    const ended = child.exited.then(
      () => undefined,
      () => undefined,
    );
    this.ended = ended;
    ended.then(() => {
      if (this.child === child) this.child = null;
    });
    if (this.cancelledFlag) {
      try {
        child.kill("SIGKILL");
      } catch {
        // already gone
      }
    }
    try {
      this.onStart?.(child);
    } catch {
      // the caller's bookkeeping failed; the process is still tracked
    }
  }

  /** Cancels the control, then stops its process if one runs: `signal`, `graceMs`, SIGKILL, `killMs`. */
  async stop(signal: NodeJS.Signals, graceMs: number, killMs: number): Promise<StopOutcome> {
    this.cancelledFlag = true;
    const child = this.child;
    const ended = this.ended;
    if (child === null || ended === null) return "none";
    const wait = (ms: number) =>
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), ms);
        ended.then(() => {
          clearTimeout(timer);
          resolve(true);
        });
      });
    try {
      child.kill(signal);
    } catch {
      // already gone, or not ours to signal: the wait tells
    }
    if (await wait(graceMs)) return "stopped";
    try {
      child.kill("SIGKILL");
    } catch {
      // as above
    }
    return (await wait(killMs)) ? "stopped" : "alive";
  }
}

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
  if (options.control?.cancelled === true) return null;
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
    options.control?.attach({ pid: proc.pid, kill: (signal) => proc.kill(signal), exited: proc.exited });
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
