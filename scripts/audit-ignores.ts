/**
 * cargo audit ignores with enforced review dates (decided 2026-12-07). cargo-audit's own config has no expiry,
 * so this script owns the list (scripts/data/audit-ignores.json):
 * - it fails once any ignore's review date has passed, or when the locked `tauri` differs from the recorded one;
 * - otherwise it prints the `--ignore <id>` arguments for cargo audit (CI), or a summary with `--check`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

interface Ignore {
  readonly id: string;
  readonly crate: string;
  readonly reason: string;
  readonly review: string;
  /** Who decided: `maintainer <date>`, or `agent <date> …` under the standing policy (data/audit-ignores.json). */
  readonly approved: string;
}
interface IgnoreFile {
  readonly tauri: string;
  readonly ignores: readonly Ignore[];
}

export function problems(file: IgnoreFile, lockedTauri: string | null, today: string): string[] {
  const found: string[] = [];
  if (lockedTauri !== file.tauri) {
    found.push(
      `tauri is ${lockedTauri ?? "missing"} in Cargo.lock but ${file.tauri} in the ignore list: review every ignore`,
    );
  }
  for (const i of file.ignores) {
    if (!/^RUSTSEC-\d{4}-\d{4}$/.test(i.id) || i.reason.trim() === "") found.push(`${i.id}: invalid entry`);
    if (!/^(maintainer|agent) \d{4}-\d{2}-\d{2}/.test(i.approved ?? "")) {
      found.push(`${i.id}: \`approved\` must say who decided (maintainer or agent, with the date)`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(i.review)) found.push(`${i.id}: review date must be YYYY-MM-DD`);
    else if (i.review < today) found.push(`${i.id} (${i.crate}): review date ${i.review} has passed`);
  }
  return found;
}

export function lockedVersion(lock: string, name: string): string | null {
  return new RegExp(`\\[\\[package\\]\\]\\nname = "${name}"\\nversion = "([^"]+)"`).exec(lock)?.[1] ?? null;
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const file = JSON.parse(readFileSync(join(import.meta.dir, "data/audit-ignores.json"), "utf8")) as IgnoreFile;
  const lock = readFileSync(join(root, "template/.lares/app/desktop/Cargo.lock"), "utf8");
  const found = problems(file, lockedVersion(lock, "tauri"), new Date().toISOString().slice(0, 10));
  if (found.length > 0) {
    console.error(`✗ cargo audit ignores need review:\n  ${found.join("\n  ")}`);
    process.exit(1);
  }
  if (Bun.argv.includes("--check")) {
    console.log(`✓ ${file.ignores.length} cargo audit ignores, all within their review dates.`);
  } else {
    console.log(file.ignores.flatMap((i) => ["--ignore", i.id]).join(" "));
  }
}
