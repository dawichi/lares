/**
 * Measures `lares doctor` at the design scale (docs/quality/testing.md, "Performance budgets"):
 * a generated vault with ~50k dataset rows and ~5k typed notes, built from the demo vault's
 * schemas. Invented data only. Usage: bun scripts/bench-doctor.ts [rows] [notes]
 */
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROWS = Number(Bun.argv[2] ?? 50_000);
const NOTES = Number(Bun.argv[3] ?? 5_000);
const REPO = fileURLToPath(new URL("../", import.meta.url));
const CLI = join(REPO, "template/.lares/app/cli/src/main.ts");

const dir = await mkdtemp(join(tmpdir(), "lares-bench-"));
try {
  await cp(join(REPO, "demo-vault"), dir, { recursive: true });
  const statuses = ["backlog", "playing", "finished", "dropped"];
  const platforms = ["pc", "switch", "board"];
  const lines = ["id,title,platform,status,acquired,price_eur,started,finished,rating,source"];
  for (let i = 1; i <= ROWS; i++) {
    const month = String((i % 12) + 1).padStart(2, "0");
    lines.push(
      `G-${String(i).padStart(6, "0")},Game ${i},${platforms[i % 3]},${statuses[i % 4]},2025-${month}-15,${(i % 7000) / 100},,,${(i % 5) + 1},Bench`,
    );
  }
  await Bun.write(join(dir, "areas/media-log/data/games.csv"), `${lines.join("\n")}\n`);
  await mkdir(join(dir, "areas/bench"), { recursive: true });
  for (let i = 1; i <= NOTES; i++) {
    await Bun.write(
      join(dir, `areas/bench/note-${i}.md`),
      `---\ntype: status\narea: bench\nupdated: 2026-01-${String((i % 28) + 1).padStart(2, "0")}\nsummary: Bench note ${i}.\n---\n\n# Note ${i}\n\nSome body text.\n`,
    );
  }
  const measure = async (label: string, args: string[]) => {
    const runs: number[] = [];
    let summary = "";
    for (let run = 0; run < 3; run++) {
      const started = performance.now();
      const proc = Bun.spawn(["bun", CLI, "doctor", ...args, "--json", "--vault", dir], { stdout: "pipe" });
      const out = await new Response(proc.stdout).text();
      const code = await proc.exited;
      runs.push(performance.now() - started);
      const parsed = JSON.parse(out) as { summary: { files: number; errors: number; elapsedMs: number } };
      summary = `exit ${code}, ${parsed.summary.files} files, ${parsed.summary.errors} errors, in-process ${parsed.summary.elapsedMs} ms`;
    }
    console.log(`${label}: ${summary}`);
    console.log(`  wall clock per run (incl. Bun startup): ${runs.map((r) => `${Math.round(r)} ms`).join(", ")}`);
  };
  console.log(`${ROWS} rows + ${NOTES} notes`);
  await measure("doctor --only contract (working tree)", ["--only", "contract"]);
  // The pre-commit path: contract on the index plus every safety check. Hook errors are expected
  // (the bench vault has no hooks installed); only the time matters here.
  const git = (...args: string[]) =>
    Bun.spawnSync(["git", "-c", "init.defaultBranch=main", ...args], {
      cwd: dir,
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    });
  git("init", "-q");
  git("add", "-A");
  await measure("doctor --staged (index, contract + safety)", ["--staged"]);
} finally {
  await rm(dir, { recursive: true, force: true });
}
