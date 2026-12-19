/** Move confirmed closures between sibling registries, so relative links keep their meaning. */
import { resolve } from "node:path";
import {
  buildSnapshot,
  daysBetween,
  isValidDate,
  parseFirstTable,
  parseMarkdown,
  type RegistryRecord,
  readVaultFiles,
  type VaultPath,
  type VaultSnapshot,
  withheld,
} from "@lares/core";
import { type Change, reviewPlan } from "./change-plan.ts";
import { putImage, readImage, safeLocation, sameImage } from "./evolution-files.ts";
import { BunVaultReader } from "./fs-reader.ts";
import { textImage } from "./release.ts";
import { resolveDate } from "./today.ts";
import { withVaultLock } from "./vault-lock.ts";

const usage = "lares archive plan | lares archive apply --approve ordinary:<digest>";

export function eligibleRows(registry: RegistryRecord, date: string) {
  const terminal =
    registry.path === "loops.md" ? ["done", "dropped"] : registry.path === "reminders.md" ? ["done", "dismissed"] : [];
  if (!terminal.length) return [];
  return registry.rows.filter(({ cells }) => {
    const closed = cells["closed"];
    return closed && isValidDate(closed) && terminal.includes(cells["status"] ?? "") && daysBetween(closed, date) >= 90;
  });
}

function archivePlan(root: string, files: Map<VaultPath, string>, snapshot: VaultSnapshot, date: string) {
  const changes: Change[] = [];
  const details = [
    `Vault: ${root}`,
    `As of ${date}, only confirmed closures at least 90 days old. No automatic commit.`,
  ];
  const proposed = new Map(files);
  function change(path: VaultPath, text: string) {
    const before = readImage(root, path);
    const original = files.get(path);
    if (!sameImage(before, original === undefined ? null : textImage(original)))
      throw Error(`Unexpected file or concurrent edit at ${path}. Review again.`);
    proposed.set(path, text);
    changes.push({ path, before, after: textImage(text) });
  }
  for (const source of snapshot.registries) {
    const rows = eligibleRows(source, date);
    if (!rows.length) continue;
    const raw = files.get(source.path) ?? "";
    const parsed = parseMarkdown(source.path, raw);
    if (withheld(Object.entries(parsed.frontmatter ?? {})))
      throw Error(`Keep restricted registry ${source.path} in place.`);
    const table = parseFirstTable(source.path, parsed.body, parsed.bodyStartLine).table;
    if (!table || /\r(?!\n)/.test(raw)) throw Error("Check registry formatting.");
    const lines = raw.split("\n");
    const eol = raw.includes("\r\n") ? "\r\n" : "\n";
    const moved = new Set(rows.map((r) => r.line));
    const years = new Set(rows.map((r) => r.cells["closed"]?.slice(0, 4)));
    for (const year of years) {
      const path = `${source.schema}.year-${year}.md` as VaultPath;
      const group = rows.filter((r) => r.cells["closed"]?.startsWith(`${year}-`));
      const header =
        [
          "---",
          "type: registry",
          `schema: ${source.schema}`,
          "---",
          "",
          `# ${source.schema} · ${year}`,
          "",
          ...lines.slice(table.headerLine - 1, table.headerLine + 1).map((l) => l.trimEnd()),
        ].join(eol) + eol;
      const old = files.get(path);
      const existing = snapshot.registries.find((r) => r.path === path);
      if (
        old !== undefined &&
        (!existing ||
          !old.startsWith(header) ||
          existing.headers.join("|") !== source.headers.join("|") ||
          old.slice(header.length).split("\n").length !== 1 + existing.rows.length ||
          !old.endsWith("\n"))
      )
        throw Error(`Unexpected layout in ${path}. Reconcile headers and trailing text before archiving.`);
      const body = group.map((r) => lines[r.line - 1]?.replace(/\r$/, "")).join(eol);
      change(path, (old ?? header) + body + eol);
      details.push(`${source.path} → ${path}: ${group.map((r) => r.cells["id"]).join(", ")}`);
    }
    change(source.path, lines.filter((_, i) => !moved.has(i + 1)).join("\n"));
  }
  const after = buildSnapshot(proposed);
  const records = (s: VaultSnapshot) =>
    s.registries.flatMap((r) => r.rows.map((row) => JSON.stringify([r.schema, row.cells]))).sort();
  if (
    after.issues.some((i) => i.severity === "error") ||
    JSON.stringify(records(after)) !== JSON.stringify(records(snapshot))
  )
    throw Error("The archive would change registry data. Check table formatting.");
  return reviewPlan("Archive closed items", details, changes);
}

export async function archiveCommand(args: readonly string[], vault: string, now = () => new Date(), write = putImage) {
  const apply = args.length === 3 && args[0] === "apply" && args[1] === "--approve";
  if (!apply && !(args.length === 1 && args[0] === "plan"))
    return { code: args.length === 1 && args[0] === "--help" ? 0 : 2, out: usage };
  const root = resolve(vault);
  const execute = async () => {
    const files = await readVaultFiles(new BunVaultReader(root));
    const snapshot = buildSnapshot(files);
    if (!snapshot.manifest || snapshot.issues.some((i) => i.severity === "error"))
      throw Error("Resolve lares doctor contract errors before archiving.");
    const day = resolveDate(snapshot, { now });
    if ("error" in day || day.note) throw Error("Set a valid vault timezone before archiving.");
    const plan = archivePlan(root, files, snapshot, day.date);
    if (!plan.changes.length) return { code: 0, out: "No file changes. No closures eligible for archiving." };
    if (!apply) return { code: 0, out: plan.summary };
    if (plan.sensitive || args[2] !== `ordinary:${plan.digest}`) throw Error("Archive plan changed. Review it again.");
    const written: Change[] = [];
    try {
      // Write all copies first. A crash may leave duplicates for doctor, never a missing record.
      for (const c of [...plan.changes].sort(
        (a, b) => Number(b.path.includes(".year-")) - Number(a.path.includes(".year-")),
      )) {
        if (!sameImage(readImage(root, c.path), c.before)) throw Error("Files changed. Review again.");
        write(root, c.path, c.after, true);
        written.push(c);
      }
    } catch (error) {
      for (const c of written.reverse()) {
        if (!sameImage(readImage(root, c.path), c.after))
          throw Error("Concurrent change during rollback. Check both copies with lares doctor.");
        putImage(root, c.path, c.before, true);
      }
      throw error;
    }
    return { code: 0, out: `Archived. Review and commit together: ${written.map((c) => c.path).join(", ")}` };
  };
  try {
    if (apply) safeLocation(root, ".lares/state/archive.lock");
    return await (apply ? withVaultLock(root, "archive", execute) : execute());
  } catch (e) {
    return { code: 1, out: e instanceof Error ? e.message : usage };
  }
}
