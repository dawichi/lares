/**
 * Durations of the commands an end-to-end script runs, printed as each one finishes (failures included), so a slow
 * CI step names its cause. Only the program and its subcommand are printed, never options, their values, paths or
 * output: those can hold approvals, repository addresses or a password source.
 */
import { basename } from "node:path";

interface Timing {
  readonly label: string;
  readonly ms: number;
}

export interface CommandTimer {
  /** Runs a synchronous command. `exitOf` reads its exit code; a throw is reported and passed on. */
  readonly sync: <T>(cmd: readonly string[], run: () => T, exitOf: (result: T) => number) => T;
  /** The same for an asynchronous one; `null` means it did not start or was stopped (`Runner`). */
  readonly async: <T>(
    cmd: readonly string[],
    run: () => Promise<T>,
    exitOf: (result: T) => number | null,
  ) => Promise<T>;
  /** The slowest commands and the total, for the end of the run. */
  readonly summary: (count?: number) => string;
}

/** `git commit`, `bun main.ts setup`, `restic restore`: the program, a script's file name and the subcommands. */
export function commandLabel(cmd: readonly string[]): string {
  const program = basename(cmd[0] ?? "").replace(/\.exe$/, "");
  let args = cmd.slice(1);
  // Restic takes its repository before the subcommand.
  if (program === "restic" && args[0] === "-r") args = args.slice(2);
  const words: string[] = [];
  for (const arg of args) {
    // Only a script's file name may hold digits: anywhere else they can be part of an ID or a digest.
    const word = /\.ts$/.test(arg) ? basename(arg) : arg;
    if (words.length === 3 || !/^([a-z][a-z-]{0,19}|[a-z][a-z0-9-]{0,29}\.ts)$/.test(word)) break;
    words.push(word);
  }
  return [program, ...words].join(" ");
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function commandTimer(
  log: (line: string) => void = console.log,
  now: () => number = () => performance.now(),
): CommandTimer {
  const timings: Timing[] = [];
  const finish = (cmd: readonly string[], started: number, outcome: string) => {
    const timing = { label: commandLabel(cmd), ms: now() - started };
    timings.push(timing);
    log(`[${seconds(timing.ms)}] ${timing.label} (${outcome})`);
  };
  const outcome = (code: number | null) => (code === null ? "did not finish" : `exit ${code}`);
  return {
    sync: (cmd, run, exitOf) => {
      const started = now();
      let result: ReturnType<typeof run>;
      try {
        result = run();
      } catch (error) {
        finish(cmd, started, "did not start");
        throw error;
      }
      finish(cmd, started, outcome(exitOf(result)));
      return result;
    },
    async: async (cmd, run, exitOf) => {
      const started = now();
      let result: Awaited<ReturnType<typeof run>>;
      try {
        result = await run();
      } catch (error) {
        finish(cmd, started, "did not start");
        throw error;
      }
      finish(cmd, started, outcome(exitOf(result)));
      return result;
    },
    summary: (count = 10) => {
      const total = timings.reduce((sum, t) => sum + t.ms, 0);
      const slowest = [...timings].sort((a, b) => b.ms - a.ms).slice(0, count);
      return [
        `Slowest of ${timings.length} commands (${seconds(total)} in all):`,
        ...slowest.map((t) => `  ${seconds(t.ms)}  ${t.label}`),
      ].join("\n");
    },
  };
}
