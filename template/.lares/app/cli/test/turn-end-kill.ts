/**
 * Test helper for hook-recovery.test.ts, run as its own process: one turn-end that is killed with SIGKILL the moment
 * `git commit` returns, as an agent does when its hook timeout runs out. Git has recorded the commit; the process dies
 * before the index is brought up to date and leaves its lock file behind.
 * Usage: bun turn-end-kill.ts <vault> <session>
 */
import { hook } from "../src/hook.ts";
import { runProcess } from "../src/process.ts";

const [vault, session] = process.argv.slice(2);
if (vault === undefined || session === undefined) throw new Error("usage: turn-end-kill.ts <vault> <session>");

const seen: string[] = [];
const answer = await hook("turn-end", JSON.stringify({ session }), {
  vault,
  run: async (cmd, options) => {
    seen.push(cmd.slice(0, 6).join(" "));
    const result = await runProcess(cmd, options);
    if (cmd[3] === "commit") {
      // An outside `kill -9`, as an agent's timeout does: `process.kill(process.pid, ...)` does not end a Bun process
      // with the signal on Linux. The sleep keeps this process from going on before the signal arrives.
      Bun.spawnSync(["kill", "-9", String(process.pid)]);
      Bun.sleepSync(30_000);
    }
    return result;
  },
});
// Only reached when nothing was killed: say what happened, so a test that expects the kill can show it.
process.stdout.write(`${JSON.stringify({ answer, seen })}\n`);
