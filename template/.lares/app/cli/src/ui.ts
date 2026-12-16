/** Only reviewed, explicitly named presentation files cross from drafts to the compiled dashboard. */
import { CUSTOM_PATH, customizedPaths, scanText } from "@lares/core";
import { type Change, reviewPlan } from "./change-plan.ts";
import { putImage, readImage, sameImage } from "./evolution-files.ts";
import { textImage } from "./release.ts";

const usage = "lares ui plan | lares ui apply --approve ordinary:<digest>";
const root = ".lares/app/desktop/ui/src/personal";
const files = ["Surface.tsx", "surface.css"];

export function uiCommand(args: readonly string[], vault: string) {
  if (args.length === 1 && args[0] === "--help") return { code: 0, out: usage };
  const apply = args.length === 3 && args[0] === "apply" && args[1] === "--approve";
  if (!apply && !(args.length === 1 && args[0] === "plan")) return { code: 2, out: usage };
  const written: Change[] = [];
  try {
    const changes: Change[] = [];
    const notes = readImage(vault, CUSTOM_PATH);
    let doc = notes?.bytes.toString("utf8") ?? "# Custom features\n";
    const declared = customizedPaths(doc);
    const additions: string[] = [];
    for (const file of files) {
      const draft = `custom/ui/${file}`;
      const after = readImage(vault, draft);
      if (!after) continue;
      const path = `${root}/${file}`;
      const before = readImage(vault, path);
      if (!before) throw new Error("Missing UI base. Check the installed release.");
      const text = after.bytes.toString("utf8");
      if (
        after.executable ||
        after.bytes.length > 512 * 1024 ||
        text.includes("\0") ||
        !after.bytes.equals(Buffer.from(text)) ||
        scanText(draft, text).length
      )
        throw new Error("Expected plain, non-executable UTF-8 source up to 512 KiB without secret matches.");
      if (!sameImage(before, after)) {
        changes.push({ path, before, after });
        if (!declared.has(path)) additions.push(path);
      }
    }
    if (additions.length) {
      doc +=
        "\n## Personal dashboard " +
        additions.map((p) => p.split("/").pop()).join(" and ") +
        "\n\n" +
        additions.map((p) => `- \`${p}\``).join("\n") +
        "\n";
      changes.push({ path: CUSTOM_PATH, before: notes, after: textImage(doc) });
    }
    const plan = reviewPlan(
      "Personal dashboard",
      [
        `Vault: ${vault}`,
        "Review custom/ui/Surface.tsx and surface.css before approving. This code runs with dashboard access after a rebuild. No automatic build or commit.",
      ],
      changes,
    );
    if (!apply) return { code: 0, out: plan.summary };
    if (args[2] !== `ordinary:${plan.digest}`) throw new Error("The UI plan changed. Review it again.");
    for (const c of plan.changes) {
      if (!sameImage(readImage(vault, c.path), c.before)) throw new Error("A destination changed. Review it again.");
      putImage(vault, c.path, c.after);
      written.push(c);
    }
    return {
      code: 0,
      out: written.length
        ? "Applied. Review the diff, build and test, then commit the selected files through Git hooks."
        : "No changes.",
    };
  } catch (e) {
    for (const c of written.reverse()) {
      if (sameImage(readImage(vault, c.path), c.after)) putImage(vault, c.path, c.before);
    }
    return { code: 2, out: e instanceof Error ? e.message : usage };
  }
}
