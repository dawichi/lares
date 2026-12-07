/** Running external tools from the CLI edge. A tool that is missing, fails to start or times out gives null. */

export interface RunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type Runner = (
  cmd: readonly string[],
  options?: { readonly cwd?: string; readonly stdin?: string; readonly env?: Readonly<Record<string, string>> },
) => Promise<RunResult | null>;

export const PROBE_TIMEOUT_MS = 5_000;

export const runProcess: Runner = async (cmd, options = {}) => {
  try {
    const proc = Bun.spawn([...cmd], {
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.env !== undefined ? { env: { ...process.env, ...options.env } } : {}),
      stdin: options.stdin !== undefined ? new TextEncoder().encode(options.stdin) : "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: PROBE_TIMEOUT_MS,
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (proc.signalCode !== null) return null;
    return { code, stdout, stderr };
  } catch {
    return null;
  }
};
